'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  cellAccess,
  enableRlsSql,
  policiesFor,
  policySql,
  replacePolicySql,
  RLS_OPS,
  type RlsAccess,
  type RlsOp,
  type RlsRole,
  verdictFor,
} from '@/lib/rls-matrix'
import type { TableRLSInfo } from '@/lib/supabase-types'
import { cn } from '@/lib/utils'

const CELL: Record<RlsAccess, { label: string; className: string }> = {
  open: { label: 'Open', className: 'hatch' },
  unknown: { label: 'Unknown', className: 'bg-warn-soft text-warn-strong' },
  none: { label: 'No policy', className: 'bg-well text-muted-foreground' },
  all: { label: 'All rows', className: 'bg-coat text-on-coat' },
  own: { label: 'Own rows', className: 'bg-own text-own-fg' },
  some: { label: 'Some rows', className: 'bg-own text-own-fg' },
}

function describe(info: TableRLSInfo, op: RlsOp, role: RlsRole) {
  const { access, policies } = verdictFor(info, op, role)
  const sql = policies.map(policySql).join('\n\n')
  switch (access) {
    case 'open':
      return {
        verdict: 'Exposed',
        color: 'text-alarm',
        why: `Row level security is off, so no policy is checked. The ${role} role can reach every row its grants allow.`,
        sql: enableRlsSql(info.tableName),
      }
    case 'unknown':
      return {
        verdict: 'Unknown',
        color: 'text-amber',
        why: 'Row level security status needs a Management API token. Connect with OAuth to read it.',
        sql: '',
      }
    case 'none': {
      const others = policiesFor(info, op)
      return {
        verdict: 'Blocked',
        color: 'text-white',
        why: others.length
          ? `The policies for ${op} do not let ${role} in, so ${role} gets nothing.`
          : `Row level security is on and no policy covers ${op}, so Postgres denies it for ${role}.`,
        sql: others.map(policySql).join('\n\n'),
      }
    }
    case 'all':
      return {
        verdict: 'All rows',
        color: 'text-coat',
        why: `A policy is always true, so ${role} reaches every row.`,
        sql,
      }
    case 'own':
      return {
        verdict: 'Own rows',
        color: 'text-coat',
        why: 'The policy compares auth.uid() with the row, so users only reach rows that belong to them.',
        sql,
      }
    case 'some':
      return {
        verdict: 'Some rows',
        color: 'text-coat',
        why: `${role} only reaches rows that pass the condition below.`,
        sql,
      }
  }
}

export function RlsMatrix({
  statuses,
  initialTable,
  role,
  onGenerate,
  onEditSql,
}: {
  statuses: TableRLSInfo[]
  initialTable?: string
  role: RlsRole
  onGenerate: (table: string) => void
  onEditSql: (sql: string) => void
}) {
  const [selected, setSelected] = useState<{ table: string; op: RlsOp }>(() => ({
    table:
      statuses.find((t) => t.tableName === initialTable)?.tableName ??
      statuses.find((t) => !t.rlsEnabled && !t.rlsUnknown)?.tableName ??
      statuses[0].tableName,
    op: 'SELECT',
  }))
  const info = statuses.find((t) => t.tableName === selected.table) ?? statuses[0]
  const detail = describe(info, selected.op, role)
  const opPolicies = info.rlsUnknown ? [] : policiesFor(info, selected.op)

  const copyFix = () => {
    navigator.clipboard.writeText(detail.sql).then(
      () => toast.success('Fix copied'),
      () => toast.error('Could not reach the clipboard')
    )
  }

  return (
    <div className="flex flex-wrap items-stretch gap-5">
      <div className="min-w-0 flex-[999_1_min(560px,100%)] overflow-x-auto rounded-xl bg-card p-3">
        <table className="w-full min-w-[640px] table-fixed border-separate border-spacing-1.5">
          <thead>
            <tr className="text-left text-[13.75px]">
              <th scope="col" className="w-[24%] px-2.5 py-1.5 font-semibold">
                Table
              </th>
              {RLS_OPS.map((op) => (
                <th key={op} scope="col" className="px-2.5 py-1.5 font-semibold">
                  {op[0] + op.slice(1).toLowerCase()}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {statuses.map((t) => {
              const n = t.policies.length
              const isBare = !t.rlsEnabled && !t.rlsUnknown
              return (
                <tr key={t.tableName}>
                  <th scope="row" className="px-2.5 py-1.5 text-left">
                    <span
                      className="block truncate font-mono text-xs font-semibold"
                      title={t.tableName}
                    >
                      {t.tableName}
                    </span>
                    <span
                      className={cn(
                        'text-[12.5px] font-medium',
                        isBare ? 'text-bad-text' : 'text-muted-foreground'
                      )}
                    >
                      {t.rlsUnknown
                        ? 'RLS unknown'
                        : isBare
                          ? 'RLS off'
                          : `${n} ${n === 1 ? 'policy' : 'policies'}`}
                    </span>
                  </th>
                  {RLS_OPS.map((op) => {
                    const cell = CELL[cellAccess(t, op)]
                    return (
                      <td key={op} className="p-0">
                        <button
                          type="button"
                          aria-pressed={selected.table === t.tableName && selected.op === op}
                          aria-label={`${op} on ${t.tableName}: ${cell.label}`}
                          onClick={() => setSelected({ table: t.tableName, op })}
                          className={cn(
                            'min-h-14 w-full rounded-lg px-2.5 py-2 text-left text-[13.75px] font-medium aria-pressed:outline-3 aria-pressed:outline-offset-1 aria-pressed:outline-foreground',
                            cell.className
                          )}
                        >
                          {cell.label}
                        </button>
                      </td>
                    )
                  })}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      <aside
        aria-live="polite"
        className="sticky top-0 flex min-w-0 flex-[1_1_min(300px,100%)] flex-col gap-[18px] self-start rounded-xl bg-panel p-6 text-white shadow-[inset_0_0_0_1px_var(--hairline)] lg:min-h-[480px]"
      >
        <div className="font-mono text-xs text-panel-muted">
          {selected.op} on {info.tableName}
        </div>
        <div className={cn('figure text-[44px] leading-none', detail.color)}>{detail.verdict}</div>
        <p className="text-[16.5px] leading-[1.55] text-code-fg">{detail.why}</p>
        <div className="mt-auto max-h-[320px] overflow-y-auto rounded-[12px] bg-deep p-4 font-mono text-[11.5px] leading-[1.8] break-words whitespace-pre-wrap text-code-fg">
          {detail.sql || `No ${selected.op} policy on ${info.tableName}.`}
        </div>
        {detail.verdict === 'Exposed' ? (
          <Button variant="coat" size="touch" onClick={copyFix}>
            Copy fix
          </Button>
        ) : opPolicies.length > 0 ? (
          <Button
            variant="coat"
            size="touch"
            onClick={() => onEditSql(opPolicies.map(replacePolicySql).join('\n\n'))}
          >
            {opPolicies.length === 1 ? 'Edit policy' : 'Edit policies'}
          </Button>
        ) : (
          detail.verdict === 'Blocked' && (
            <Button variant="coat" size="touch" onClick={() => onGenerate(info.tableName)}>
              Generate policy
            </Button>
          )
        )}
      </aside>
    </div>
  )
}
