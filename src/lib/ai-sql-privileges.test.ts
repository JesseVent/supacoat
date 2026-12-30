import { expect, test } from 'bun:test'

const sql = await Bun.file(`${import.meta.dir}/../../public/sql/supa_aisql--1.0.1.sql`).text()
const created = [
  ...new Set(
    [...sql.matchAll(/^create (?:or replace )?(?:function|aggregate) public\.(\w+)\s*\(/gim)].map(
      (m) => m[1]
    )
  ),
]
const revokedFrom = (name: string) =>
  new RegExp(`^revoke all\\s+on function public\\.${name}\\([^)]*\\)\\s+from ([^;]+);`, 'im')
    .exec(sql)?.[1]
    .split(/,\s*/) ?? []

// Supabase grants new public functions to anon by name, so revoking from public is not enough.
test('no AI function can be called with only the publishable key', () => {
  expect(created.length).toBeGreaterThanOrEqual(14)
  for (const name of created)
    expect([name, revokedFrom(name)]).toEqual([name, expect.arrayContaining(['public', 'anon'])])
})

test('the internal functions cannot be called by signed-in users either', () => {
  for (const name of created.filter((n) => n.startsWith('_'))) {
    expect([name, revokedFrom(name)]).toEqual([name, expect.arrayContaining(['authenticated'])])
  }
})
