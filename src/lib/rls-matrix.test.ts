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
const table = (policies: RLSPolicy[], over: Partial<TableRLSInfo> = {}): TableRLSInfo => ({
  tableName: 'posts',
  rlsEnabled: true,
  policies,
  ...over,
})

test('RLS off is open to every role, whatever policies exist', () => {
  const t = table([policy({})], { rlsEnabled: false })
  expect(cellAccess(t, 'DELETE')).toBe('open')
  expect(verdictFor(t, 'DELETE', 'anon').access).toBe('open')
})

test('unknown RLS status is never reported as open', () => {
  const t = table([], { rlsEnabled: false, rlsUnknown: true })
  expect(cellAccess(t, 'SELECT')).toBe('unknown')
  expect(verdictFor(t, 'SELECT', 'anon').access).toBe('unknown')
})

test('RLS on with no matching policy blocks', () => {
  const t = table([policy({ cmd: 'SELECT' })])
  expect(cellAccess(t, 'DELETE')).toBe('none')
  expect(verdictFor(t, 'DELETE', 'authenticated').access).toBe('none')
})

test('classifies filters: true, own row, anything else', () => {
  const access = (qual: string) => cellAccess(table([policy({ qual })]), 'SELECT')
  expect(access('true')).toBe('all')
  expect(access('(true)')).toBe('all')
  expect(access('auth.uid() = user_id')).toBe('own')
  expect(access('(( SELECT auth.uid() AS uid) = user_id)')).toBe('own')
  expect(access('user_id = (select auth.uid())')).toBe('own')
  expect(access('auth.uid() IS NOT NULL')).toBe('some')
  expect(access('auth.uid() = user_id OR is_public')).toBe('some')
  expect(access("status = 'live'")).toBe('some')
})

test('INSERT is judged on WITH CHECK, and ALL policies fall back to USING', () => {
  expect(
    cellAccess(table([policy({ cmd: 'INSERT', qual: null, with_check: 'auth.uid() = user_id' })]), 'INSERT')
  ).toBe('own')
  const all = table([policy({ cmd: 'ALL', qual: 'auth.uid() = user_id' })])
  expect(cellAccess(all, 'INSERT')).toBe('own')
  expect(cellAccess(all, 'DELETE')).toBe('own')
})

test('a policy only applies to its own roles; public covers both', () => {
  const authed = table([policy({ roles: '{authenticated}' })])
  expect(verdictFor(authed, 'SELECT', 'anon').access).toBe('none')
  expect(verdictFor(authed, 'SELECT', 'authenticated').access).toBe('all')
  expect(verdictFor(table([policy({ roles: '{public}' })]), 'SELECT', 'anon').access).toBe('all')
})

test('permissive policies widen, restrictive ones only narrow', () => {
  const own = policy({ policyname: 'own', qual: 'auth.uid() = user_id' })
  const everyone = policy({ policyname: 'everyone' })
  const restrict = policy({ policyname: 'r', permissive: 'RESTRICTIVE', qual: 'not banned' })
  expect(cellAccess(table([own, everyone]), 'SELECT')).toBe('all')
  expect(cellAccess(table([restrict]), 'SELECT')).toBe('none')
  expect(cellAccess(table([everyone, restrict]), 'SELECT')).toBe('some')
})

test('policySql rebuilds the statement and quotes identifiers', () => {
  expect(
    policySql(
      policy({ policyname: 'Say "hi"', cmd: 'UPDATE', qual: 'a = 1', with_check: 'a = 2' })
    )
  ).toBe(
    'CREATE POLICY "Say ""hi"""\n  ON "public"."posts" FOR UPDATE\n  TO authenticated\n  USING (a = 1)\n  WITH CHECK (a = 2);'
  )
})
