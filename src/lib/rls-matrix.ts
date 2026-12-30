import type { RLSPolicy, TableRLSInfo } from '@/lib/supabase-types'

export const RLS_OPS = ['SELECT', 'INSERT', 'UPDATE', 'DELETE'] as const
export type RlsOp = (typeof RLS_OPS)[number]
export type RlsRole = 'anon' | 'authenticated'

/** What a role can reach: open = RLS off, none = no policy lets it in. */
export type RlsAccess = 'open' | 'unknown' | 'none' | 'all' | 'own' | 'some'

export interface RlsVerdict {
  access: RlsAccess
  /** Every policy that applies, permissive and restrictive. */
  policies: RLSPolicy[]
}

function rolesOf(policy: RLSPolicy): string[] {
  return policy.roles
    .replace(/[{}"]/g, '')
    .split(',')
    .map((r) => r.trim())
}

/** The condition that decides `op`: WITH CHECK for inserts, USING for the rest. */
export function conditionFor(policy: RLSPolicy, op: RlsOp): string {
  const condition = op === 'INSERT' ? (policy.with_check ?? policy.qual) : policy.qual
  return condition ?? 'true'
}

const UID = String.raw`\(?\s*(?:select\s+)?auth\.uid\(\)(?:\s+as\s+\w+)?\s*\)?`
const OWN_ROW = new RegExp(`${UID}\\s*=|=\\s*${UID}`, 'i')

function classify(condition: string): RlsAccess {
  if (/^[\s(]*true[\s)]*$/i.test(condition)) return 'all'
  return OWN_ROW.test(condition) && !/\bor\b/i.test(condition) ? 'own' : 'some'
}

export const policiesFor = (info: TableRLSInfo, op: RlsOp): RLSPolicy[] =>
  info.policies.filter((p) => p.cmd === op || p.cmd === 'ALL')

function evaluate(info: TableRLSInfo, op: RlsOp, role?: RlsRole): RlsVerdict {
  if (info.rlsUnknown) return { access: 'unknown', policies: [] }
  if (!info.rlsEnabled) return { access: 'open', policies: [] }

  const policies = policiesFor(info, op).filter((p) => {
    if (!role) return true
    const roles = rolesOf(p)
    return roles.includes(role) || roles.includes('public')
  })
  const permissive = policies.filter((p) => p.permissive !== 'RESTRICTIVE')
  if (permissive.length === 0) return { access: 'none', policies }

  const reach = permissive.map((p) => classify(conditionFor(p, op)))
  const access = reach.includes('all') ? 'all' : reach.includes('some') ? 'some' : 'own'
  const narrowed = access === 'all' && permissive.length < policies.length
  return { access: narrowed ? 'some' : access, policies }
}

/** The widest access any role gets, for the matrix cell. */
export const cellAccess = (info: TableRLSInfo, op: RlsOp): RlsAccess => evaluate(info, op).access

export const verdictFor = (info: TableRLSInfo, op: RlsOp, role: RlsRole): RlsVerdict =>
  evaluate(info, op, role)

const ident = (name: string) => `"${name.replace(/"/g, '""')}"`

export const enableRlsSql = (table: string) =>
  `ALTER TABLE ${ident(table)}\n  ENABLE ROW LEVEL SECURITY;`

export function policySql(policy: RLSPolicy): string {
  const lines = [
    `CREATE POLICY ${ident(policy.policyname)}`,
    `  ON ${ident(policy.schemaname)}.${ident(policy.tablename)}${policy.permissive === 'RESTRICTIVE' ? ' AS RESTRICTIVE' : ''} FOR ${policy.cmd}`,
    `  TO ${rolesOf(policy).join(', ')}`,
  ]
  if (policy.qual) lines.push(`  USING (${policy.qual})`)
  if (policy.with_check) lines.push(`  WITH CHECK (${policy.with_check})`)
  return `${lines.join('\n')};`
}

/** Postgres cannot rewrite a policy in place, so an edit is a drop and a create in one go. */
export const replacePolicySql = (policy: RLSPolicy) =>
  `BEGIN;\nDROP POLICY ${ident(policy.policyname)} ON ${ident(policy.schemaname)}.${ident(policy.tablename)};\n${policySql(policy)}\nCOMMIT;`
