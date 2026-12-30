import { expect, test } from 'bun:test'
import { insertFromSchema, type SchemaItem } from './sql-insert'

const table = (name: string): SchemaItem => ({ kind: 'table', name })
const column = (name: string, from = 'documents'): SchemaItem => ({
  kind: 'column',
  name,
  table: from,
})
const click = (query: string, item: SchemaItem, start = query.length, end = start) =>
  insertFromSchema(query, start, end, item)

test('a table in an empty editor becomes a runnable query', () => {
  const { query } = click('  \n', table('documents'))
  expect(query).toBe('select *\nfrom public.documents\nlimit 100;')
})

test('columns build up one select list, wherever the cursor is', () => {
  let query = click('', column('id')).query
  expect(query).toBe('select id\nfrom public.documents\nlimit 100;')
  query = click(query, column('name')).query
  query = click(query, column('slug'), 0).query
  expect(query).toBe('select id, name, slug\nfrom public.documents\nlimit 100;')
  expect(click(query, column('name')).query).toBe(query)
})

test('a column replaces the star of its own table', () => {
  const start = click('', table('documents')).query
  expect(click(start, column('id')).query).toBe('select id\nfrom public.documents\nlimit 100;')
})

test('a column of another table is inserted, not added to the list', () => {
  const query = 'select id\nfrom public.documents\nlimit 100;'
  const next = click(query, column('email', 'users'), 9).query
  expect(next).toBe('select id, email\nfrom public.documents\nlimit 100;')
})

test('inserts at the cursor with the separators SQL needs', () => {
  expect(click('select * from', table('users')).query).toBe('select * from public.users')
  expect(click('select * from t where ', column('id', 't')).query).toBe('select * from t where id')
  expect(click('select * from t order by id', column('name', 't')).query).toBe(
    'select * from t order by id, name'
  )
  expect(click('select count()', column('id', 't'), 13).query).toBe('select count(id)')
  const both = click('select * from x where y', table('users'), 14, 15)
  expect(both.query).toBe('select * from public.users where y')
  expect(both.caret).toBe('select * from public.users'.length)
})

test('quotes a name only when Postgres needs it', () => {
  expect(click('', column('createdAt', 'DataAsset')).query).toBe(
    'select "createdAt"\nfrom public."DataAsset"\nlimit 100;'
  )
  expect(click('', column('order', 'a"b')).query).toBe(
    'select "order"\nfrom public."a""b"\nlimit 100;'
  )
})

test('a function in an empty editor is called with the cursor in its brackets', () => {
  const next = click('', { kind: 'function', name: 'ai_complete' })
  expect(next.query).toBe('select public.ai_complete();')
  expect(next.caret).toBe('select public.ai_complete('.length)
})
