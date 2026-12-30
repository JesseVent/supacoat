import type { AdvisorLint } from '@/lib/supabase-types'

/** Shorter wording for the rules people hit most. */
const SHORT: Record<string, [RegExp, string]> = {
  rls_disabled_in_public: [/^Table (\S+) is public, but RLS.*$/, '$1 has no row level security'],
  function_search_path_mutable: [
    /^Function (\S+) has a role mutable search_path.*$/,
    '$1 has a mutable search_path',
  ],
  auth_rls_initplan: [
    /^Table (\S+) has a row level security policy (.+) that re-evaluates.*$/,
    'Policy $2 on $1 re-runs auth per row',
  ],
  unindexed_foreign_keys: [
    /^Table \S+ has a foreign key (\S+) without a covering index.*$/,
    '$1 has no covering index',
  ],
}

/** The linter's own message, unless a known rule matches its expected wording. */
export function advisorTitle({ name, detail }: Pick<AdvisorLint, 'name' | 'detail'>): string {
  const plain = detail.replace(/`/g, '')
  const short = SHORT[name]
  return short ? plain.replace(short[0], short[1]) : plain
}
