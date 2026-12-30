import { expect, test } from 'bun:test'
import { advisorTitle } from './advisor-titles'

test('shortens the common linter messages', () => {
  const cases = [
    [
      'rls_disabled_in_public',
      'Table `public.likes` is public, but RLS has not been enabled',
      'public.likes has no row level security',
    ],
    [
      'function_search_path_mutable',
      'Function `public.handle_new_user` has a role mutable search_path',
      'public.handle_new_user has a mutable search_path',
    ],
    [
      'auth_rls_initplan',
      'Table `public.posts` has a row level security policy `Owners can edit` that re-evaluates auth.uid() for each row',
      'Policy Owners can edit on public.posts re-runs auth per row',
    ],
    [
      'unindexed_foreign_keys',
      'Table `public.comments` has a foreign key `comments_post_id_fkey` without a covering index',
      'comments_post_id_fkey has no covering index',
    ],
  ]
  for (const [name, detail, title] of cases) expect(advisorTitle({ name, detail })).toBe(title)
})

test('keeps a message it does not recognise', () => {
  expect(advisorTitle({ name: 'other_rule', detail: 'View `public.v` is odd' })).toBe(
    'View public.v is odd'
  )
  expect(advisorTitle({ name: 'rls_disabled_in_public', detail: 'New `wording`' })).toBe(
    'New wording'
  )
})
