import { parseMcpSqlRows } from '@/lib/mcp-response-parser'
import { projectRefFromUrl, SupabaseMcpClient } from '@/lib/supabase-mcp-client'
import type { SupabaseConnection } from '@/lib/supabase-types'

type KeyConnection = Pick<SupabaseConnection, 'supabaseUrl' | 'anonKey'> &
  Partial<Pick<SupabaseConnection, 'serviceRoleKey' | 'accessToken'>>
type KeyLookup = (projectRef: string, accessToken: string) => Promise<string | null>

const VAULT_SECRET_NAME = 'devtool-edge-fn-key'
const TTL_MS = 5 * 60 * 1000
const cache = new Map<string, { key: string; expires: number }>()

export async function fromVault(projectRef: string, accessToken: string): Promise<string | null> {
  const client = new SupabaseMcpClient({ projectRef, accessToken })
  try {
    const raw = await client.callTool('execute_sql', {
      query: `SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = '${VAULT_SECRET_NAME}' LIMIT 1`,
    })
    return parseMcpSqlRows<{ decrypted_secret: string }>(raw)[0]?.decrypted_secret ?? null
  } finally {
    client.disconnect().catch(() => {})
  }
}

/** Works when the signed-in token may read API keys; otherwise the next option is used. */
async function fromManagementApi(projectRef: string, accessToken: string): Promise<string | null> {
  const res = await fetch(
    `https://api.supabase.com/v1/projects/${encodeURIComponent(projectRef)}/api-keys?reveal=true`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  )
  if (!res.ok) return null
  const keys = (await res.json()) as { name?: string; type?: string; api_key?: string }[]
  const usable = keys.filter((k) => k.api_key && !/[*·•]/.test(k.api_key))
  const pick =
    usable.find((k) => k.type === 'secret') ?? usable.find((k) => k.name === 'service_role')
  return pick?.api_key ?? null
}

/**
 * The best key for server-side calls to the project: the saved secret key, then one stored in
 * the project's Vault, then one read with the signed-in token, then the publishable key.
 */
export async function resolveProjectKey(
  connection: KeyConnection,
  lookups: KeyLookup[] = [fromVault, fromManagementApi]
): Promise<{ key: string; isSecret: boolean }> {
  if (connection.serviceRoleKey) return { key: connection.serviceRoleKey, isSecret: true }

  const { accessToken, supabaseUrl, anonKey } = connection
  const projectRef = projectRefFromUrl(supabaseUrl)
  if (accessToken && projectRef) {
    // The whole token is the cache key, so one user's key is never served to another.
    const isDefault = lookups.includes(fromVault)
    const cacheKey = `${lookups.length}:${projectRef}:${accessToken}`
    const cached = isDefault ? cache.get(cacheKey) : undefined
    if (cached && cached.expires > Date.now()) return { key: cached.key, isSecret: true }
    for (const lookup of lookups) {
      const key = await lookup(projectRef, accessToken).catch(() => null)
      if (!key) continue
      if (isDefault) cache.set(cacheKey, { key, expires: Date.now() + TTL_MS })
      return { key, isSecret: true }
    }
  }
  return { key: anonKey, isSecret: false }
}
