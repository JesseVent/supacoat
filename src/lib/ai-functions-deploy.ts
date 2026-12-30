interface DeployOptions {
  projectRef: string
  /** Replace a function called `ai` that this tool did not deploy. */
  replace: boolean
  /** Management API call, relative to /v1/projects/{ref}. */
  request: (
    method: string,
    path: string,
    body?: unknown
  ) => Promise<{ status: number; text: string }>
  runSql: (query: string) => Promise<Record<string, unknown>[]>
}

export type DeployResult =
  | { status: 'ok'; hasProviderKey: boolean }
  | { status: 'needs_token' }
  | { status: 'needs_replace' }

const quote = (value: string) => `'${value.replace(/'/g, "''")}'`

/**
 * The same steps as `ai.deploy()` in supa_aisql, run from here so the access token never has
 * to be stored in the user's database.
 */
export async function deployAiFunction({
  projectRef,
  replace,
  request,
  runSql,
}: DeployOptions): Promise<DeployResult> {
  const [installed] = await runSql(
    `select ai._edge_function_source() as source,
       (select value from ai._config where key = 'sql_secret') as secret`
  )
  const source = String(installed?.source ?? '')
  // Without this check anyone holding the publishable key could call the function.
  if (!source.includes('x-ai-sql-secret')) {
    throw new Error('The AI functions are not installed on this project yet, or are out of date.')
  }

  const keys = await request('GET', '/api-keys')
  if (keys.status === 401 || keys.status === 403) return { status: 'needs_token' }
  if (keys.status >= 400) throw new Error(`Could not read the API keys: ${keys.text}`)
  const anonKey = (JSON.parse(keys.text) as { name: string; api_key: string }[]).find(
    (k) => k.name === 'anon'
  )?.api_key
  if (!anonKey) throw new Error('This project has no legacy anon key, which the functions need.')

  const secrets = await request('GET', '/secrets')
  if (secrets.status === 401 || secrets.status === 403) return { status: 'needs_token' }
  if (secrets.status >= 400) throw new Error(`Could not read the secrets: ${secrets.text}`)
  const hasProviderKey = (JSON.parse(secrets.text) as { name: string }[]).some(
    (s) => s.name === 'OPENAI_API_KEY'
  )

  const saved = typeof installed.secret === 'string' ? installed.secret : null
  const secret =
    saved ??
    Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) =>
      b.toString(16).padStart(2, '0')
    ).join('')

  const set = await request('POST', '/secrets', [{ name: 'AI_SQL_SECRET', value: secret }])
  if (set.status === 401 || set.status === 403) return { status: 'needs_token' }
  if (set.status >= 400) throw new Error(`Could not set AI_SQL_SECRET: ${set.text}`)

  let deployed = await request('POST', '/functions', {
    slug: 'ai',
    name: 'ai',
    body: source,
    verify_jwt: true,
  })
  if (deployed.status >= 400 && /duplicated function slug/i.test(deployed.text)) {
    if (!saved && !replace) return { status: 'needs_replace' }
    deployed = await request('PATCH', '/functions/ai', { body: source, verify_jwt: true })
  }
  if (deployed.status === 401 || deployed.status === 403) return { status: 'needs_token' }
  if (deployed.status >= 400) throw new Error(`Could not deploy the function: ${deployed.text}`)

  await runSql(
    `insert into ai._config (key, value)
     values ('project_ref', ${quote(projectRef)}), ('anon_key', ${quote(anonKey)}), ('sql_secret', ${quote(secret)})
     on conflict (key) do update set value = excluded.value`
  )
  return { status: 'ok', hasProviderKey }
}
