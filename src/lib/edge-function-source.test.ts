import { expect, test } from 'bun:test'
import { brotliCompressSync } from 'node:zlib'
import { sourceFromBundle, sourceFromToolResult } from './edge-function-source'

test('reads the source from the tool result', () => {
  const files = [
    { name: 'lib.ts', content: 'export const a = 1' },
    { name: 'index.ts', content: 'Deno.serve()' },
  ]
  const code = sourceFromToolResult(JSON.stringify({ entrypoint_path: 'index.ts', files }))
  expect(code).toBe('// index.ts\nDeno.serve()\n\n// lib.ts\nexport const a = 1')
  expect(sourceFromToolResult(JSON.stringify({ files: [files[1]] }))).toBe('Deno.serve()')
  expect(sourceFromToolResult(JSON.stringify({ source_code: 'x' }))).toBe('x')
  expect(sourceFromToolResult(JSON.stringify({ files: [] }))).toBeNull()
})

const map = (name: string, content: string) =>
  JSON.stringify({ version: 3, sources: [name], sourcesContent: [content], mappings: 'AAAA' })
const source = `const s = "}\\"{"; // é\nDeno.serve()`
const bundle = Buffer.concat([
  Buffer.from('ESZIP2.1\0\0\u00ff compiled {"version":3 broken '),
  Buffer.from(map('file:///src/index.ts', source)),
  Buffer.from([0, 255, 254]),
  Buffer.from(map('https://deno.land/std/http.ts', 'library')),
])

test('recovers the original files from a compiled bundle, without libraries', () => {
  expect(sourceFromBundle(bundle)).toBe(source)
})

test('reads a compressed bundle', () => {
  const compressed = Buffer.concat([Buffer.from('EZBR'), brotliCompressSync(bundle)])
  expect(sourceFromBundle(compressed)).toBe(source)
})

test('returns null when a bundle holds no source', () => {
  expect(sourceFromBundle(Buffer.from('ESZIP2.1 nothing here'))).toBeNull()
  expect(sourceFromBundle(Buffer.from('EZBR not brotli'))).toBeNull()
})
