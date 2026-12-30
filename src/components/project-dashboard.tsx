'use client'

import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  HardDrive,
  HeartPulse,
  Info,
  Loader2,
  Shield,
  XCircle,
} from 'lucide-react'
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { DEMO_INDEXES, IndexViewer } from '@/components/index-viewer'
import { LatencyMonitor, useLatencyPing } from '@/components/latency-monitor'
import { calculateScore, SecurityScore } from '@/components/security-score'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { advisorTitle } from '@/lib/advisor-titles'
import { apiFetch } from '@/lib/api-auth'
// Types used indirectly via SecurityScore component
import { DEMO_ADVISOR_LINTS, DEMO_CONNECTION_ID } from '@/lib/demo-data'
import type { AdvisorLint, AdvisorsResult } from '@/lib/supabase-types'
import { cn } from '@/lib/utils'
import { type ActivityType, useSupabaseStore } from '@/store/supabase-store'

interface ProjectInfo {
  id: string
  name: string
  ref: string
  region: string
  created_at: string
  database_version: string
  plan_type: string
  project_url: string
  status: string
}

interface ProjectStats {
  tables_count: number
  rls_policies_count: number
  edge_functions_count: number
}

interface HealthCheck {
  name: string
  status: 'pass' | 'fail' | 'warn'
  message: string
}

// ─── Index summary (aggregates of /api/database/indexes) ───

interface ApiIndexRow {
  indexname: string
  scans: number
  size: string
}

interface IndexSummary {
  count: number
  bytes: number
  scans: number
  unused: number
  unusedBytes: number
  largestUnused: { name: string; size: string }[]
  top: { name: string; scans: number }[]
}

const SIZE_UNITS: Record<string, number> = {
  bytes: 1,
  kb: 1024,
  mb: 1024 ** 2,
  gb: 1024 ** 3,
  tb: 1024 ** 4,
}

/** pg_size_pretty output ("856 kB", "7.8 GB") back to bytes. */
function parseSize(size: string): number {
  const match = /^([\d.]+)\s*(bytes|kB|MB|GB|TB)$/i.exec(size.trim())
  if (!match) return 0
  return Number(match[1]) * (SIZE_UNITS[match[2].toLowerCase()] ?? 1)
}

function formatBytes(bytes: number): [string, string] {
  if (bytes >= 1024 ** 3) return [(bytes / 1024 ** 3).toFixed(1), 'GB']
  if (bytes >= 1024 ** 2) return [(bytes / 1024 ** 2).toFixed(1), 'MB']
  if (bytes >= 1024) return [(bytes / 1024).toFixed(0), 'kB']
  return [String(bytes), 'B']
}

/** 14_400_000 → ["14.4", "M"] so the number and its unit can be sized apart. */
function formatCount(n: number): [string, string] {
  if (n >= 1e9) return [(n / 1e9).toFixed(1), 'B']
  if (n >= 1e6) return [(n / 1e6).toFixed(1), 'M']
  if (n >= 1e3) return [(n / 1e3).toFixed(0), 'K']
  return [String(n), '']
}

function summarizeIndexes(rows: ApiIndexRow[]): IndexSummary {
  const unused = rows.filter((r) => (Number(r.scans) || 0) === 0)
  return {
    count: rows.length,
    bytes: rows.reduce((a, r) => a + parseSize(r.size || ''), 0),
    scans: rows.reduce((a, r) => a + (Number(r.scans) || 0), 0),
    unused: unused.length,
    unusedBytes: unused.reduce((a, r) => a + parseSize(r.size || ''), 0),
    largestUnused: [...unused]
      .sort((a, b) => parseSize(b.size || '') - parseSize(a.size || ''))
      .slice(0, 3)
      .map((r) => ({ name: r.indexname, size: r.size })),
    top: [...rows]
      .sort((a, b) => (Number(b.scans) || 0) - (Number(a.scans) || 0))
      .slice(0, 3)
      .map((r) => ({ name: r.indexname, scans: Number(r.scans) || 0 })),
  }
}

/** A big number over its label. */
function Figure({ value, label }: { value: ReactNode; label: string }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="figure">{value}</span>
      <span className="text-[13.75px] font-medium">{label}</span>
    </div>
  )
}

const plural = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`

const BARE_BAR =
  'border-[1.5px] border-alarm bg-[repeating-linear-gradient(135deg,var(--alarm)_0_2px,transparent_2px_7px)]'

const CARD = 'flex min-w-0 flex-col rounded-xl p-6 shadow-[inset_0_0_0_1px_var(--hairline)]'

// ─── Fix these first ───

const LEVELS: Record<AdvisorLint['level'], { rank: number; label: string; className: string }> = {
  ERROR: { rank: 0, label: 'Error', className: 'bg-err-soft text-err-strong' },
  WARN: { rank: 1, label: 'Warning', className: 'bg-warn-soft text-warn-strong' },
  INFO: { rank: 2, label: 'Info', className: 'bg-quiet text-quiet-fg' },
}

/** Plainer than the linter's own description, for the rules people hit most. */
const LINT_ADVICE: Record<string, string> = {
  rls_disabled_in_public: 'Anyone with the anon key can reach every row.',
  function_search_path_mutable: 'Set search_path on the function.',
  auth_rls_initplan: 'Wrap it in a select so it runs once per query.',
  unindexed_foreign_keys: 'Joins on this key will slow down as it grows.',
}

/** The four most serious rules, one row each: a rule often fires on dozens of objects. */
function topLints(lints: AdvisorLint[]): { lint: AdvisorLint; more: number }[] {
  const byRule = new Map<string, AdvisorLint[]>()
  for (const lint of lints) byRule.set(lint.name, [...(byRule.get(lint.name) ?? []), lint])
  return [...byRule.values()]
    .map((group) => ({ lint: group[0], more: group.length - 1 }))
    .sort((a, b) => LEVELS[a.lint.level].rank - LEVELS[b.lint.level].rank)
    .slice(0, 4)
}

function FixFirst({
  lints,
  error,
  onOpen,
}: {
  lints: AdvisorLint[] | null
  error: string | null
  onOpen: (panel: 'rls' | 'resource-warnings') => void
}) {
  const rows = topLints(lints ?? [])
  return (
    <section className={cn(CARD, 'flex-[2_1_min(520px,100%)] gap-3.5 bg-card')}>
      <h2 className="section-title">Fix these first</h2>
      {rows.length > 0 ? (
        <ul className="flex flex-col gap-2">
          {rows.map(({ lint, more }) => {
            const level = LEVELS[lint.level]
            const isRls = lint.name.includes('rls_disabled') || lint.name.includes('no_policy')
            return (
              <li
                key={lint.cacheKey}
                className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 rounded-[10px] bg-well px-3.5 py-2.5"
              >
                <span
                  className={cn(
                    'w-[62px] shrink-0 rounded-[4px] py-1 text-center text-xs font-semibold',
                    level.className
                  )}
                >
                  {level.label}
                </span>
                <span className="flex min-w-0 flex-[1_1_240px] flex-col">
                  <b className="text-[14.5px] font-semibold break-words">{advisorTitle(lint)}</b>
                  <span className="text-[13.75px] text-muted-foreground">
                    {LINT_ADVICE[lint.name] ?? lint.title}
                    {more > 0 && ` And ${more} more like it.`}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => onOpen(isRls ? 'rls' : 'resource-warnings')}
                  className="min-h-11 text-[13.75px] font-semibold text-link underline underline-offset-4 hover:text-link-hover"
                >
                  {isRls ? 'Open RLS' : 'View fix'}
                </button>
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="text-[14.5px] text-muted-foreground">
          {error
            ? `Could not load advisors. ${error}`
            : lints
              ? 'The database linter found nothing to fix.'
              : 'Loading advisors…'}
        </p>
      )}
    </section>
  )
}

function getHealthIcon(status: string) {
  switch (status) {
    case 'healthy':
      return <CheckCircle2 className="size-4 text-primary" />
    case 'degraded':
      return <AlertTriangle className="size-4 text-amber-500" />
    case 'unhealthy':
      return <XCircle className="size-4 text-red-500" />
    default:
      return <HeartPulse className="size-4 text-muted-foreground" />
  }
}

function formatDate(dateStr: string) {
  try {
    return new Date(dateStr).toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    })
  } catch {
    return dateStr
  }
}

function getActivityDotColor(type: ActivityType): string {
  switch (type) {
    case 'schema':
      return 'bg-primary'
    case 'rls':
      return 'bg-red-500'
    case 'function':
      return 'bg-amber-500'
    case 'sql':
      return 'bg-cyan-500'
    case 'connection':
      return 'bg-primary'
    default:
      return 'bg-muted-foreground'
  }
}

function getActivityBadgeColor(type: ActivityType): string {
  switch (type) {
    case 'schema':
      return 'text-primary border-primary/30 dark:text-primary dark:border-primary/30'
    case 'rls':
      return 'text-red-600 border-red-200 dark:text-red-400 dark:border-red-800'
    case 'function':
      return 'text-amber-600 border-amber-200 dark:text-amber-400 dark:border-amber-800'
    case 'sql':
      return 'text-cyan-600 border-cyan-200 dark:text-cyan-400 dark:border-cyan-800'
    case 'connection':
      return 'text-primary border-primary/30'
    default:
      return ''
  }
}

function formatRelativeTime(timestamp: string): string {
  try {
    const now = Date.now()
    const then = new Date(timestamp).getTime()
    const diff = now - then
    const seconds = Math.floor(diff / 1000)
    const minutes = Math.floor(seconds / 60)
    const hours = Math.floor(minutes / 60)
    const days = Math.floor(hours / 24)

    if (seconds < 10) return 'just now'
    if (seconds < 60) return `${seconds} seconds ago`
    if (minutes < 60) return `${minutes} minute${minutes !== 1 ? 's' : ''} ago`
    if (hours < 24) return `${hours} hour${hours !== 1 ? 's' : ''} ago`
    return `${days} day${days !== 1 ? 's' : ''} ago`
  } catch {
    return timestamp
  }
}

export function ProjectDashboard() {
  const {
    activeConnectionId,
    connections,
    tables,
    rlsStatuses,
    edgeFunctions,
    activityLog,
    latencyHistory,
    setActivePanel,
  } = useSupabaseStore()

  const activeConnection = connections.find((c) => c.id === activeConnectionId)
  const isDemoMode = activeConnectionId === DEMO_CONNECTION_ID
  const { ping, isPinging } = useLatencyPing()

  const [projectInfo, setProjectInfo] = useState<ProjectInfo | null>(null)
  const [projectStats, setProjectStats] = useState<ProjectStats | null>(null)
  const [isLoadingProject, setIsLoadingProject] = useState(false)
  const [projectError, setProjectError] = useState<string | null>(null)

  // Health check state
  const [healthStatus, setHealthStatus] = useState<{
    status: 'healthy' | 'degraded' | 'unhealthy'
    checks: HealthCheck[]
  } | null>(null)
  const [isLoadingHealth, setIsLoadingHealth] = useState(false)

  // Aggregates for the Indexes card. IndexViewer fetches the same endpoint for
  // its own table — one extra call on this panel, no shared state to thread.
  const [indexSummary, setIndexSummary] = useState<IndexSummary | null>(null)

  const [lints, setLints] = useState<AdvisorLint[] | null>(null)
  const [lintError, setLintError] = useState<string | null>(null)

  // Detail sections below the grid — collapsed until a grid card links into one.
  const [latencyOpen, setLatencyOpen] = useState(false)
  const [securityOpen, setSecurityOpen] = useState(false)
  const [indexOpen, setIndexOpen] = useState(false)
  const [activityOpen, setActivityOpen] = useState(false)
  const indexSectionRef = useRef<HTMLDivElement>(null)

  const openIndexes = () => {
    setIndexOpen(true)
    // Wait for the collapsible to lay out before scrolling to it.
    requestAnimationFrame(() =>
      indexSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    )
  }

  // Computed stats from store
  const computedStats = useMemo(() => {
    const totalPolicies = rlsStatuses.reduce((acc, r) => acc + r.policies.length, 0)
    return {
      tables_count: tables.length,
      rls_policies_count: totalPolicies,
      edge_functions_count: edgeFunctions.length,
    }
  }, [tables, rlsStatuses, edgeFunctions])

  // Fetch project info
  const fetchProjectInfo = useCallback(async () => {
    if (!activeConnectionId) return
    setIsLoadingProject(true)
    setProjectError(null)
    try {
      const res = await apiFetch('/api/project', activeConnection)
      const data = await res.json()
      if (data.project) {
        setProjectInfo(data.project)
      }
      if (data.stats) {
        setProjectStats(data.stats)
      }
      if (data.error) {
        setProjectError(data.error)
      }
    } catch {
      setProjectError('Failed to fetch project info')
    } finally {
      setIsLoadingProject(false)
    }
  }, [activeConnectionId, activeConnection])

  // Fetch health check
  const fetchHealthCheck = useCallback(async () => {
    if (!activeConnectionId || isDemoMode) return
    setIsLoadingHealth(true)
    try {
      const res = await apiFetch(`/api/connections/${activeConnectionId}/health`, activeConnection)
      const data = await res.json()
      if (data.status) {
        setHealthStatus({ status: data.status, checks: data.checks || [] })
      }
    } catch {
      // silently fail
    } finally {
      setIsLoadingHealth(false)
    }
  }, [activeConnectionId, isDemoMode, activeConnection])

  // Fetch index aggregates
  const fetchIndexSummary = useCallback(async () => {
    if (isDemoMode) {
      // Same sample set the Index viewer below renders, so the two agree.
      setIndexSummary(
        summarizeIndexes(
          DEMO_INDEXES.map((i) => ({ indexname: i.indexName, scans: i.scans, size: i.size }))
        )
      )
      return
    }
    if (!activeConnection) return
    try {
      const res = await apiFetch('/api/database/indexes', activeConnection)
      const data = await res.json()
      if (Array.isArray(data.indexes)) {
        setIndexSummary(summarizeIndexes(data.indexes as ApiIndexRow[]))
      }
    } catch {
      // The Indexes card degrades to em-dashes; the Index viewer below reports the error.
    }
  }, [isDemoMode, activeConnection])

  const fetchLints = useCallback(async () => {
    setLintError(null)
    if (isDemoMode) {
      setLints(DEMO_ADVISOR_LINTS)
      return
    }
    if (!activeConnection) return
    try {
      const res = await apiFetch('/api/advisors', activeConnection)
      const data = (await res.json()) as AdvisorsResult
      if (!res.ok || data.error) setLintError(data.error ?? `Request failed (${res.status}).`)
      else setLints(data.lints ?? [])
    } catch {
      setLintError('The request failed.')
    }
  }, [isDemoMode, activeConnection])

  useEffect(() => {
    fetchLints()
    fetchProjectInfo()
    fetchHealthCheck()
    fetchIndexSummary()
  }, [fetchLints, fetchProjectInfo, fetchHealthCheck, fetchIndexSummary])

  // Use computed stats (from store) which are always accurate,
  // falling back to API stats if needed
  const displayStats = {
    tables_count: computedStats.tables_count || projectStats?.tables_count || 0,
    rls_policies_count: computedStats.rls_policies_count || projectStats?.rls_policies_count || 0,
    edge_functions_count:
      computedStats.edge_functions_count || projectStats?.edge_functions_count || 0,
  }

  // Same breakdown the SecurityScore card below renders, so the two never disagree.
  const security = useMemo(() => calculateScore(rlsStatuses, tables), [rlsStatuses, tables])
  const securityScore = rlsStatuses.length === 0 ? 0 : security.score

  const latency = useMemo(() => {
    if (latencyHistory.length === 0) return null
    const durations = latencyHistory.map((r) => r.duration)
    return {
      avg: Math.round(durations.reduce((a, b) => a + b, 0) / durations.length),
      min: Math.min(...durations),
      max: Math.max(...durations),
    }
  }, [latencyHistory])

  const displayName = projectInfo?.name || activeConnection?.name || 'Unknown Project'
  const displayRegion = projectInfo?.region || '—'
  const displayCreatedAt = projectInfo?.created_at || activeConnection?.createdAt || ''
  const displayDbVersion =
    projectInfo?.database_version && projectInfo.database_version !== 'unknown'
      ? projectInfo.database_version
      : '—'
  const displayPlan =
    projectInfo?.plan_type && projectInfo.plan_type !== 'unknown' ? projectInfo.plan_type : '—'

  // The header prints only what the project API actually knows — an "unknown"
  // region or a missing Postgres version is left out, not shown as a dash.
  const headerFacts = [
    displayDbVersion !== '—' && `Postgres ${displayDbVersion}`,
    displayRegion !== '—' && displayRegion !== 'unknown' && displayRegion,
    displayPlan !== '—' && `${displayPlan[0].toUpperCase()}${displayPlan.slice(1)} plan`,
    displayCreatedAt && `created ${formatDate(displayCreatedAt)}`,
  ].filter((fact): fact is string => Boolean(fact))

  const bareCount = security.tablesWithoutRLS.length
  const protectedCount = security.tablesFullyProtected.length
  const noPolicyCount = security.tablesWithRLSNoPolicies.length
  const [indexSize, indexSizeUnit] = formatBytes(indexSummary?.bytes ?? 0)

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="flex min-w-0 flex-col gap-2">
          <h1 className="panel-title">{displayName}</h1>
          <span className="text-[13.75px] text-muted-foreground">
            {headerFacts.join(', ')}
            {healthStatus && `${headerFacts.length ? ', ' : ''}connection ${healthStatus.status}`}
          </span>
          {projectError && <p className="text-[13.75px] text-warn-strong">{projectError}</p>}
        </div>
        <Button
          variant="soft"
          size="touch"
          onClick={() => {
            fetchProjectInfo()
            fetchIndexSummary()
            fetchLints()
          }}
          disabled={isLoadingProject}
        >
          {isLoadingProject && <Loader2 className="animate-spin" />}
          Refresh
        </Button>
      </div>

      <div className="flex flex-wrap gap-5">
        <section className={cn(CARD, 'flex-[1_1_min(340px,100%)] gap-4 bg-panel text-white')}>
          <h2 className="section-title">Security score</h2>
          {rlsStatuses.length === 0 ? (
            <p className="text-[14.5px] text-panel-muted">
              No RLS data yet. Load it from the RLS panel.
            </p>
          ) : (
            <>
              <div className="flex items-baseline gap-2.5">
                <span
                  className={cn(
                    'figure text-[128px] leading-[.82] font-stretch-75%',
                    securityScore >= 80
                      ? 'text-coat'
                      : securityScore >= 60
                        ? 'text-amber'
                        : securityScore >= 40
                          ? 'text-[#ff9b57]'
                          : 'text-alarm'
                  )}
                >
                  {securityScore}
                </span>
                <span className="text-[16.5px] text-panel-muted">/ 100</span>
              </div>
              <div className="mt-auto flex flex-col gap-3">
                <div
                  role="img"
                  aria-label={`${protectedCount} of ${rlsStatuses.length} tables have row level security with policies, ${bareCount} have none`}
                  className="flex gap-[5px]"
                >
                  {/* Past 24 tables a bar each is too thin to read, so scale the counts instead. */}
                  {(rlsStatuses.length <= 24
                    ? [
                        ...security.tablesFullyProtected.map((t) => ['bg-coat', t.tableName, 1]),
                        ...security.tablesWithRLSNoPolicies.map((t) => [
                          'bg-amber',
                          t.tableName,
                          1,
                        ]),
                        ...security.tablesWithoutRLS.map((t) => [BARE_BAR, t.tableName, 1]),
                      ]
                    : [
                        ['bg-coat', 'Protected', protectedCount],
                        ['bg-amber', 'No policies', noPolicyCount],
                        [BARE_BAR, 'Without RLS', bareCount],
                      ].filter(([, , n]) => Number(n) > 0)
                  ).map(([className, title, grow]) => (
                    <span
                      key={title}
                      title={String(title)}
                      className={cn('h-10 min-w-0 rounded-[4px]', className)}
                      style={{ flex: `${grow} 1 0` }}
                    />
                  ))}
                </div>
                <div className="flex flex-wrap justify-between gap-x-3 text-[13.75px]">
                  <span>{plural(protectedCount, 'table')} protected</span>
                  {noPolicyCount > 0 && (
                    <span className="text-amber">{noPolicyCount} with no policies</span>
                  )}
                  <span className={bareCount > 0 ? 'text-[#f58a75]' : 'text-panel-muted'}>
                    {bareCount} without RLS
                  </span>
                </div>
              </div>
            </>
          )}
          <Button variant="coat" size="touch" onClick={() => setActivePanel('rls')}>
            {bareCount > 0 ? `Fix ${plural(bareCount, 'table')}` : 'Open RLS'}
          </Button>
        </section>
        <FixFirst lints={lints} error={lintError} onOpen={setActivePanel} />
      </div>

      <div className="flex flex-wrap gap-5">
        <section className={cn(CARD, 'flex-[2_1_min(520px,100%)] gap-[22px] bg-card')}>
          <div className="flex flex-wrap items-end justify-between gap-5">
            <h2 className="section-title">
              <button type="button" onClick={openIndexes} className="hover:text-link">
                Indexes
              </button>
            </h2>
            {indexSummary && (
              <div className="flex gap-9 [&_span+span]:text-muted-foreground">
                <Figure value={indexSummary.count} label="indexes" />
                <Figure value={indexSize} label={`${indexSizeUnit} total`} />
                <Figure value={formatCount(indexSummary.scans).join('')} label="scans" />
              </div>
            )}
          </div>
          {indexSummary && indexSummary.count > 0 ? (
            <div className="flex flex-wrap gap-7">
              <div className="flex min-w-0 flex-[1_1_300px] flex-col gap-3">
                <h3 className="text-[13.75px] font-semibold">Most scanned</h3>
                {indexSummary.top.map((idx) => (
                  <div key={idx.name} className="flex items-center gap-3 font-mono text-xs">
                    <span className="w-[166px] shrink truncate" title={idx.name}>
                      {idx.name}
                    </span>
                    <span className="min-w-10 flex-1">
                      <span
                        className="block h-3.5 rounded-[3px] bg-coat"
                        style={{
                          width: `${Math.max(1, (idx.scans / (indexSummary.top[0].scans || 1)) * 100)}%`,
                        }}
                      />
                    </span>
                    <span className="min-w-[52px] shrink-0 text-right">
                      {idx.scans.toLocaleString('en-US')}
                    </span>
                  </div>
                ))}
              </div>
              <div className="flex min-w-0 flex-[1_1_270px] flex-col gap-1.5">
                <h3 className="text-[13.75px] font-semibold">
                  {indexSummary.unused > 0
                    ? `Never scanned, ${formatBytes(indexSummary.unusedBytes).join(' ')} to reclaim`
                    : 'Every index has been scanned'}
                </h3>
                <table className="w-full font-mono text-[11px]">
                  <tbody>
                    {indexSummary.largestUnused.map((idx) => (
                      <tr key={idx.name} className="border-b border-border last:border-0">
                        <th
                          scope="row"
                          title={idx.name}
                          className="py-[9px] pr-3 text-left font-normal break-all"
                        >
                          {idx.name}
                        </th>
                        <td className="py-[9px] text-right whitespace-nowrap">{idx.size}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <p className="text-[14.5px] text-muted-foreground">No index statistics yet.</p>
          )}
        </section>

        <div className="flex min-w-0 flex-[1_1_min(340px,100%)] flex-col gap-5">
          <section className={cn(CARD, 'gap-[18px] bg-coat text-on-coat')}>
            <h2 className="section-title">Database</h2>
            <div className="flex gap-8">
              <Figure value={displayStats.tables_count} label="tables" />
              <Figure value={displayStats.rls_policies_count} label="policies" />
              <Figure value={displayStats.edge_functions_count} label="functions" />
            </div>
          </section>
          <section
            className={cn(
              CARD,
              'flex-1 flex-row flex-wrap items-center justify-between gap-3.5 bg-poster text-poster-fg'
            )}
          >
            <div className="flex flex-col gap-1.5">
              <h2 className="section-title">Latency</h2>
              <span aria-live="polite" className="text-[14.5px]">
                {latency
                  ? `${latency.avg} ms average, ${latency.min} to ${latency.max} ms`
                  : 'Not measured yet.'}
              </span>
            </div>
            <Button
              size="touch"
              onClick={ping}
              disabled={isPinging || !activeConnectionId}
              className="bg-white font-semibold text-[#171717] hover:bg-white/85"
            >
              {isPinging && <Loader2 className="animate-spin" />}
              Ping now
            </Button>
          </section>
        </div>
      </div>

      {/* Connection Latency Monitor — Collapsible */}
      <div>
        <Collapsible open={latencyOpen} onOpenChange={setLatencyOpen}>
          <div className="flex items-center gap-2 mb-3">
            <CollapsibleTrigger asChild>
              <Button variant="ghost" size="sm" className="gap-1.5 p-1 h-auto hover:bg-accent/50">
                {latencyOpen ? (
                  <ChevronDown className="size-4 text-muted-foreground" />
                ) : (
                  <ChevronRight className="size-4 text-muted-foreground" />
                )}
                <Activity className="size-4 text-primary" />
                <span className="text-sm font-semibold">Connection Latency</span>
                <Badge variant="outline" className="text-[10px] ml-1">
                  Monitor
                </Badge>
              </Button>
            </CollapsibleTrigger>
          </div>
          <CollapsibleContent>
            <LatencyMonitor />
          </CollapsibleContent>
        </Collapsible>
      </div>

      {/* Security Score + Connection Health Row — Collapsible */}
      <div>
        <Collapsible open={securityOpen} onOpenChange={setSecurityOpen}>
          <div className="flex items-center gap-2 mb-3">
            <CollapsibleTrigger asChild>
              <Button variant="ghost" size="sm" className="gap-1.5 p-1 h-auto hover:bg-accent/50">
                {securityOpen ? (
                  <ChevronDown className="size-4 text-muted-foreground" />
                ) : (
                  <ChevronRight className="size-4 text-muted-foreground" />
                )}
                <Shield className="size-4 text-primary" />
                <span className="text-sm font-semibold">Security &amp; Health</span>
                <Badge variant="secondary" className="text-[10px] ml-1">
                  {securityScore}/100
                </Badge>
              </Button>
            </CollapsibleTrigger>
          </div>
          <CollapsibleContent>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Security Score */}
              <div className="flex flex-col gap-0">
                <SecurityScore rlsStatuses={rlsStatuses} tables={tables} />
              </div>

              {/* Connection Health */}
              <Card>
                <CardHeader>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <HeartPulse className="size-5 text-primary" />
                      <CardTitle>Connection Health</CardTitle>
                      <TooltipProvider>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Info className="size-3.5 text-muted-foreground cursor-help" />
                          </TooltipTrigger>
                          <TooltipContent side="right" className="max-w-[220px]">
                            Verifies your Supabase credentials and connectivity
                          </TooltipContent>
                        </Tooltip>
                      </TooltipProvider>
                    </div>
                    {!isDemoMode && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={fetchHealthCheck}
                        disabled={isLoadingHealth}
                        className="gap-1.5"
                      >
                        {isLoadingHealth ? (
                          <Loader2 className="size-3.5 animate-spin" />
                        ) : (
                          <Activity className="size-3.5" />
                        )}
                        Check
                      </Button>
                    )}
                  </div>
                  <CardDescription>Real-time connection health status</CardDescription>
                </CardHeader>
                <CardContent>
                  {isDemoMode ? (
                    <div className="flex flex-col items-center justify-center py-8 text-center">
                      <div className="size-12 rounded-full bg-amber-500/10 flex items-center justify-center mb-3">
                        <AlertTriangle className="size-6 text-amber-500" />
                      </div>
                      <p className="text-sm font-medium mb-1">Demo Mode</p>
                      <p className="text-xs text-muted-foreground max-w-[240px]">
                        Health checks are not available in demo mode. Connect to a real project to
                        see health status.
                      </p>
                    </div>
                  ) : healthStatus ? (
                    <div className="flex flex-col gap-3">
                      <div className="flex items-center gap-2 mb-1">
                        {getHealthIcon(healthStatus.status)}
                        <span className="text-sm font-semibold capitalize">
                          {healthStatus.status}
                        </span>
                      </div>
                      {healthStatus.checks.map((check) => (
                        <div
                          key={check.name}
                          className="flex items-start gap-3 p-2 rounded-md hover:bg-muted/50 transition-colors"
                        >
                          {check.status === 'pass' ? (
                            <CheckCircle2 className="size-4 text-primary mt-0.5 shrink-0" />
                          ) : check.status === 'warn' ? (
                            <AlertTriangle className="size-4 text-amber-500 mt-0.5 shrink-0" />
                          ) : (
                            <XCircle className="size-4 text-red-500 mt-0.5 shrink-0" />
                          )}
                          <div className="min-w-0">
                            <p className="text-sm font-medium">{check.name}</p>
                            <p className="text-xs text-muted-foreground">{check.message}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : !isLoadingHealth ? (
                    <div className="flex flex-col items-center justify-center py-8 text-center">
                      <HeartPulse className="size-8 text-muted-foreground/40 mb-2" />
                      <p className="text-sm text-muted-foreground">No health check data yet</p>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={fetchHealthCheck}
                        className="mt-3"
                      >
                        Run Health Check
                      </Button>
                    </div>
                  ) : (
                    <div className="flex items-center justify-center py-8">
                      <Loader2 className="size-6 animate-spin text-muted-foreground" />
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>
          </CollapsibleContent>
        </Collapsible>
      </div>

      {/* Database Index Viewer — Collapsible */}
      <div ref={indexSectionRef}>
        <Collapsible open={indexOpen} onOpenChange={setIndexOpen}>
          <div className="flex items-center gap-2 mb-3">
            <CollapsibleTrigger asChild>
              <Button variant="ghost" size="sm" className="gap-1.5 p-1 h-auto hover:bg-accent/50">
                {indexOpen ? (
                  <ChevronDown className="size-4 text-muted-foreground" />
                ) : (
                  <ChevronRight className="size-4 text-muted-foreground" />
                )}
                <HardDrive className="size-4 text-primary" />
                <span className="text-sm font-semibold">Database Indexes</span>
                <Badge variant="outline" className="text-[10px] ml-1">
                  Performance
                </Badge>
              </Button>
            </CollapsibleTrigger>
          </div>
          <CollapsibleContent>
            <IndexViewer />
          </CollapsibleContent>
        </Collapsible>
      </div>

      {/* Recent Activity — Activity Timeline — Collapsible */}
      <div>
        <Collapsible open={activityOpen} onOpenChange={setActivityOpen}>
          <div className="flex items-center gap-2 mb-3">
            <CollapsibleTrigger asChild>
              <Button variant="ghost" size="sm" className="gap-1.5 p-1 h-auto hover:bg-accent/50">
                {activityOpen ? (
                  <ChevronDown className="size-4 text-muted-foreground" />
                ) : (
                  <ChevronRight className="size-4 text-muted-foreground" />
                )}
                <Clock className="size-4 text-primary" />
                <span className="text-sm font-semibold">Recent Activity</span>
                {activityLog.length > 0 && (
                  <Badge variant="secondary" className="text-[10px] ml-1">
                    {activityLog.length} event{activityLog.length !== 1 ? 's' : ''}
                  </Badge>
                )}
              </Button>
            </CollapsibleTrigger>
          </div>
          <CollapsibleContent>
            <Card>
              <CardContent>
                {activityLog.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-10 text-center">
                    <div className="size-14 rounded-2xl bg-muted/50 flex items-center justify-center mb-4">
                      <Activity className="size-7 text-muted-foreground/50" />
                    </div>
                    <p className="text-sm font-medium mb-1">No activity yet</p>
                    <p className="text-xs text-muted-foreground max-w-[280px]">
                      Actions like fetching schema, running RLS tests, executing SQL queries, and
                      invoking edge functions will appear here.
                    </p>
                  </div>
                ) : (
                  <div className="relative max-h-96 overflow-y-auto space-y-0">
                    {activityLog.slice(0, 10).map((entry, index) => (
                      <div
                        key={entry.id}
                        className="flex items-start gap-3 py-3 animate-slide-in-left"
                        style={{ animationDelay: `${index * 50}ms`, animationFillMode: 'both' }}
                      >
                        {/* Timeline dot + line */}
                        <div className="flex flex-col items-center shrink-0">
                          <div
                            className={cn(
                              'size-3 rounded-full ring-2 ring-background shrink-0 mt-1',
                              getActivityDotColor(entry.type)
                            )}
                          />
                          {index < Math.min(activityLog.length, 10) - 1 && (
                            <div className="w-px flex-1 bg-border mt-1 min-h-6" />
                          )}
                        </div>
                        {/* Content */}
                        <div className="flex-1 min-w-0 pb-1">
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-medium truncate">{entry.action}</span>
                            <Badge
                              variant="outline"
                              className={cn(
                                'text-[10px] px-1.5 py-0 shrink-0',
                                getActivityBadgeColor(entry.type)
                              )}
                            >
                              {entry.type}
                            </Badge>
                          </div>
                          {entry.details && (
                            <p className="text-xs text-muted-foreground mt-0.5 truncate">
                              {entry.details}
                            </p>
                          )}
                          <p className="text-[10px] text-muted-foreground/70 mt-0.5">
                            {formatRelativeTime(entry.timestamp)}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </CollapsibleContent>
        </Collapsible>
      </div>
    </div>
  )
}
