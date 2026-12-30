import { expect, test } from 'bun:test'
import { parseFunctionNotes } from './edge-function-utils'
import { inferFunctionNotes } from './infer-function-schema'

const params = (source: string) =>
  parseFunctionNotes(inferFunctionNotes(source)).params.map(
    ({ name, type, required }) => `${name} ${type} ${required ? 'required' : 'optional'}`
  )

test('reads destructured fields, defaults and renames', () => {
  expect(
    params(`const { query, limit = 10, tags = [], dry = false, user: u } = await req.json();`)
  ).toEqual([
    'query string required',
    'limit number optional',
    'tags array optional',
    'dry boolean optional',
    'user string required',
  ])
})

test('uses TypeScript types when they are there', () => {
  const expected = ['id string required', 'count number optional', 'labels array required']
  expect(
    params(`interface Body { id: string; count?: number; labels: string[] }
      const body: Body = await req.json()`)
  ).toEqual(expected)
  expect(
    params(`type Body = { id: string; count?: number; labels: string[] }
      const { id, count, labels } = (await req.json()) as Body`)
  ).toEqual(expected)
})

test('follows a payload into the handlers it is passed to', () => {
  const source = `
    serve(async (req) => {
      const payload = await req.json()
      if (payload.type === 'document.process') return handle(payload)
      else if (payload.type === 'job.retry') return retry(payload)
    })
    async function handle(event) { const { documentId } = event; use(event.record.name) }
    const retry = async (p) => { await run(p.jobId) }
    function unrelated(event) { return event.secret }`
  expect(params(source).sort()).toEqual([
    'documentId string required',
    'jobId string required',
    'record object required',
    'type string required',
  ])
  expect(inferFunctionNotes(source)).toContain('document.process, job.retry')
})

test('reads query string parameters', () => {
  expect(params(`const id = new URL(req.url).searchParams.get('id')`)).toEqual([
    'id string optional',
  ])
})

test('returns nothing when the function takes no input', () => {
  expect(inferFunctionNotes(`Deno.serve(() => new Response('ok'))`)).toBe('')
})
