/// <reference types="bun-types" />
import { expect, test } from 'bun:test'
import { cellAccess, policySql, verdictFor } from './rls-matrix'
import type { RLSPolicy, TableRLSInfo } from './supabase-types'

const policy = (over: Partial<RLSPolicy>): RLSPolicy => ({
  schemaname: 'public',
  tablename: 'posts',
  policyname: 'p',
  permissive: 'PERMISSIVE',
  roles: '{authenticated}',
  cmd: 'SELECT',
  qual: 'true',
  with_check: null,
  ...over,
})
const table = (p: RLSPolicy): TableRLSInfo => ({
  tableName: 'posts',
  rlsEnabled: true,
  policies: [p],
})
const select = (qual: string) => cellAccess(table(policy({ qual })), 'SELECT')

test('only a lone column comparison counts as own rows', () => {
  for (const qual of [
    'auth.uid() = user_id',
    '(user_id = auth.uid())',
    '(posts."userId" = ( SELECT auth.uid() AS uid))',
  ])
    expect(select(qual)).toBe('own')
  for (const qual of [
    'NOT (auth.uid() = user_id)',
    '(auth.uid() = user_id) IS NOT TRUE',
    '(auth.uid() = user_id) = false',
    'EXISTS ( SELECT 1 FROM members m WHERE (m.user_id = auth.uid()))',
    'CASE WHEN auth.uid() = user_id THEN true ELSE true END',
    'user_id >= auth.uid()',
    'user_id != auth.uid()',
    'auth.uid() = auth.uid()',
  ])
    expect(select(qual)).toBe('some')
})

test('an UPDATE that may write rows to someone else is not own rows', () => {
  const update = (with_check: string | null) =>
    cellAccess(
      table(policy({ cmd: 'UPDATE', qual: 'auth.uid() = user_id', with_check })),
      'UPDATE'
    )
  expect(update('true')).toBe('some')
  expect(update('auth.uid() = user_id')).toBe('own')
  expect(update(null)).toBe('own')
})

test('role names are parsed from the array literal and quoted in SQL', () => {
  const sql = policySql(policy({ roles: '{public,anon,"x; DROP TABLE posts","a,\\"b"}' }))
  expect(sql).toContain('\n  TO PUBLIC, anon, "x; DROP TABLE posts", "a,""b"\n')
})

test('a quoted role holding a comma does not match a real role', () => {
  expect(verdictFor(table(policy({ roles: '{"x,anon"}' })), 'SELECT', 'anon').access).toBe('none')
})
