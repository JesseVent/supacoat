import { expect, test } from 'bun:test'
import { deployAiFunction } from './ai-functions-deploy'

type Reply = { status: number; body?: unknown }

function setup(replies: Record<string, Reply[]>, savedSecret: string | null = null) {
  const calls: { method: string; path: string; body: string }[] = []
  const sql: string[] = []
  const request = async (method: string, path: string, body?: unknown) => {
    calls.push({ method, path, body: JSON.stringify(body ?? null) })
    const reply = replies[`${method} ${path}`]?.shift() ?? { status: 201, body: {} }
    return { status: reply.status, text: JSON.stringify(reply.body ?? {}) }
  }
  const runSql = async (query: string) => {
    sql.push(query)
    return query.includes('_edge_function_source')
      ? [{ source: "Deno.serve('x-ai-sql-secret')", secret: savedSecret }]
      : []
  }
  return {
    calls,
    sql,
    run: (replace = false) => deployAiFunction({ request, runSql, projectRef: 'abc', replace }),
  }
}

const keys = { 'GET /api-keys': [{ status: 200, body: [{ name: 'anon', api_key: "an'on" }] }] }
const secrets = { 'GET /secrets': [{ status: 200, body: [{ name: 'OPENAI_API_KEY' }] }] }

test('sets the secret, deploys, then saves the config', async () => {
  const { calls, sql, run } = setup({ ...keys, ...secrets })
  expect(await run()).toEqual({ status: 'ok', hasProviderKey: true })
  expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
    'GET /api-keys',
    'GET /secrets',
    'POST /secrets',
    'POST /functions',
  ])
  expect(calls[2].body).toMatch(/AI_SQL_SECRET.*[0-9a-f]{64}/)
  expect(sql.at(-1)).toContain("'an''on'")
})

test('reports a missing provider key', async () => {
  const { run } = setup({ ...keys, 'GET /secrets': [{ status: 200, body: [] }] })
  expect(await run()).toEqual({ status: 'ok', hasProviderKey: false })
})

test('asks for another token when this one is refused, before changing anything', async () => {
  for (const status of [401, 403]) {
    const { calls, sql, run } = setup({ 'GET /api-keys': [{ status }] })
    expect(await run()).toEqual({ status: 'needs_token' })
    expect(calls).toHaveLength(1)
    expect(sql).toHaveLength(1)
  }
})

const duplicate = {
  'POST /functions': [{ status: 400, body: { message: 'Duplicated function slug' } }],
}

test("does not replace someone else's function called ai without a yes", async () => {
  const first = setup({ ...keys, ...secrets, ...duplicate })
  expect(await first.run()).toEqual({ status: 'needs_replace' })
  expect(first.calls.some((c) => c.method === 'PATCH')).toBe(false)
  expect(first.sql).toHaveLength(1)
})

test('replaces it after a yes, or when it is already ours', async () => {
  const again = {
    'POST /functions': [{ status: 409, body: { message: 'Duplicated function slug' } }],
  }
  const agreed = setup({ ...keys, ...secrets, ...again })
  expect((await agreed.run(true)).status).toBe('ok')
  expect(agreed.calls.at(-1)?.path).toBe('/functions/ai')

  const more = {
    'GET /api-keys': [{ status: 200, body: [{ name: 'anon', api_key: 'a' }] }],
    'GET /secrets': [{ status: 200, body: [] }],
    'POST /functions': [{ status: 400, body: { message: 'Duplicated function slug' } }],
  }
  const ours = setup(more, 'f'.repeat(64))
  expect((await ours.run()).status).toBe('ok')
  expect(ours.calls[2].body).toContain('f'.repeat(64))
})

test('stops with the reason when a step fails', async () => {
  const { sql, run } = setup({
    'GET /api-keys': [{ status: 200, body: [{ name: 'anon', api_key: 'a' }] }],
    'GET /secrets': [{ status: 200, body: [] }],
    'POST /functions': [{ status: 500, body: { message: 'boom' } }],
  })
  await expect(run()).rejects.toThrow('boom')
  expect(sql).toHaveLength(1)
})
