import { expect, test } from 'bun:test'
import { resolveProjectKey } from './project-secret-key'

const connection = { supabaseUrl: 'https://abc.supabase.co', anonKey: 'pub', accessToken: 'tok' }
const none = async () => null
const some = (key: string) => async () => key

test('uses the best key available, in order', async () => {
  const saved = { ...connection, serviceRoleKey: 'saved' }
  expect(await resolveProjectKey(saved, [some('vault')])).toEqual({ key: 'saved', isSecret: true })
  expect(await resolveProjectKey(connection, [some('vault'), some('api')])).toEqual({
    key: 'vault',
    isSecret: true,
  })
  expect(await resolveProjectKey(connection, [none, some('api')])).toEqual({
    key: 'api',
    isSecret: true,
  })
  expect(await resolveProjectKey(connection, [none, none])).toEqual({ key: 'pub', isSecret: false })
})

test('a failing lookup falls through, and no token means no lookup', async () => {
  const fail = async () => {
    throw new Error('down')
  }
  expect(await resolveProjectKey(connection, [fail])).toEqual({ key: 'pub', isSecret: false })
  expect(await resolveProjectKey({ ...connection, accessToken: null }, [some('vault')])).toEqual({
    key: 'pub',
    isSecret: false,
  })
})
