import { expect, test } from 'bun:test'
import { isTextFile } from './text-file'

test('knows text by type or by file name', () => {
  expect(isTextFile('text/plain', 'a')).toBe(true)
  expect(isTextFile('application/json', 'a')).toBe(true)
  expect(isTextFile('application/octet-stream', 'docling.MD')).toBe(true)
  expect(isTextFile('', 'query.sql')).toBe(true)
  expect(isTextFile('application/octet-stream', 'data.parquet')).toBe(false)
  expect(isTextFile('image/png', 'notes.md.png')).toBe(false)
  expect(
    isTextFile('application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'a.docx')
  ).toBe(false)
})
