'use client'

import { ArrowRight, Trash2 } from 'lucide-react'
import { type CSSProperties, type ReactNode, useState } from 'react'
import { AppLogo } from '@/components/app-logo'
import { calculateScore } from '@/components/security-score'
import { ThemeToggle } from '@/components/theme-toggle'
import { Button } from '@/components/ui/button'
import { DEMO_CONNECTION_ID, DEMO_RLS_STATUSES, DEMO_TABLES } from '@/lib/demo-data'
import type { RLSPolicy, SupabaseConnection } from '@/lib/supabase-types'
import { cn } from '@/lib/utils'

const REPO_URL = 'https://github.com/JesseVent/supacoat'

export type ConnectionHealth = 'healthy' | 'degraded' | 'unhealthy' | 'checking'

interface LandingPageProps {
  connections: SupabaseConnection[]
  health: Record<string, ConnectionHealth>
  onDemo: () => void
  onConnect: () => void
  onOpen: (id: string) => void
  onDelete: (id: string) => void
}

export function LandingPage(props: LandingPageProps) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <header className="sticky top-0 z-10 border-b border-sidebar-border bg-background/90 backdrop-blur-2xl">
        <div className="mx-auto flex max-w-[1264px] flex-wrap items-center justify-between gap-x-4 px-5 py-2 sm:px-8">
          <a
            href="#top"
            className="font-display flex min-h-11 items-center gap-2.5 text-[19px] leading-none font-bold font-stretch-[90%]"
          >
            <AppLogo className="size-[30px]" />
            Supacoat
          </a>
          <nav aria-label="Main" className="flex items-center gap-1.5">
            <NavLink href="#panels">Panels</NavLink>
            <NavLink href="#local">Run locally</NavLink>
            <NavLink href={REPO_URL}>GitHub</NavLink>
            <ThemeToggle />
            <Button
              variant="soft"
              size="touch"
              className="hidden sm:inline-flex"
              onClick={props.onConnect}
            >
              Connect Supabase
            </Button>
          </nav>
        </div>
      </header>
      <main id="top">
        <Hero onDemo={props.onDemo} onConnect={props.onConnect} />
        {props.connections.length > 0 && <Connections {...props} />}
        <Panels />
        <RunLocally />
      </main>
      <footer className="mx-auto flex max-w-[1264px] flex-wrap items-center justify-between gap-3 px-5 py-6 text-[13.75px] text-muted-foreground sm:px-8">
        <span>Supacoat is a personal project, not an official Supabase product.</span>
        <a href={REPO_URL} className={NAV_LINK}>
          GitHub
        </a>
      </footer>
    </div>
  )
}

const NAV_LINK =
  'inline-flex min-h-11 items-center rounded-lg px-3 font-mono text-[11px] tracking-[.04em] text-muted-foreground uppercase hover:bg-card hover:text-foreground'

function NavLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} className={cn(NAV_LINK, 'hidden md:inline-flex')}>
      {children}
    </a>
  )
}

// ─── Hero: press a bare table to coat it ───

/** The policy a coated tile gets, so the score moves the way the real one would. */
const starterPolicy = (table: string): RLSPolicy => ({
  schemaname: 'public',
  tablename: table,
  policyname: 'Users can view own rows',
  permissive: 'PERMISSIVE',
  roles: '{authenticated}',
  cmd: 'SELECT',
  qual: 'auth.uid() = user_id',
  with_check: null,
})

function scoreColor(score: number): string {
  if (score >= 80) return 'text-coat'
  if (score >= 60) return 'text-amber'
  if (score >= 40) return 'text-[#ff9b57]'
  return 'text-alarm'
}

const TILE =
  'relative flex min-h-[132px] flex-col justify-between overflow-hidden rounded-[12px] p-3.5 text-left leading-[1.45] *:relative'

function Hero({ onDemo, onConnect }: { onDemo: () => void; onConnect: () => void }) {
  const [coated, setCoated] = useState<string[]>([])

  const statuses = DEMO_RLS_STATUSES.map((t) =>
    coated.includes(t.tableName)
      ? { ...t, rlsEnabled: true, policies: [starterPolicy(t.tableName)] }
      : t
  )
  const { score } = calculateScore(statuses, DEMO_TABLES)
  const bareCount = DEMO_RLS_STATUSES.filter((t) => !t.rlsEnabled).length

  return (
    <section className="mx-auto flex max-w-[1264px] flex-wrap items-center gap-14 px-5 pt-12 pb-20 sm:px-8 sm:pt-16 sm:pb-[88px]">
      <div className="flex min-w-0 flex-[1_1_min(460px,100%)] flex-col gap-7">
        <h1 className="display-1">Supabase devtools, in your browser</h1>
        <p className="max-w-[480px] text-[18px] leading-[1.6] text-pretty text-muted-foreground">
          Map the schema, audit row level security, test edge functions, run AI SQL and watch
          traces. Open the demo, no account needed.
        </p>
        <div className="flex flex-wrap gap-3">
          <Button variant="coat" size="touch" className="h-[52px] px-6 text-base" onClick={onDemo}>
            Try the demo
          </Button>
          <Button
            variant="soft"
            size="touch"
            className="h-[52px] px-6 text-base"
            onClick={onConnect}
          >
            Connect a project
          </Button>
        </div>
      </div>

      <div className="flex min-w-0 flex-[1_1_min(540px,100%)] flex-col gap-2.5">
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(150px,100%),1fr))] gap-2.5">
          {statuses.map((table) => {
            const name = (
              <span className="font-mono text-[13px] font-semibold break-all">
                {table.tableName}
              </span>
            )
            const n = table.policies.length
            const status = (
              <span className="text-[13.75px] font-medium">
                {table.rlsEnabled ? `RLS on, ${n} ${n === 1 ? 'policy' : 'policies'}` : 'RLS off'}
              </span>
            )
            const startsBare = DEMO_RLS_STATUSES.some(
              (t) => t.tableName === table.tableName && !t.rlsEnabled
            )
            if (!startsBare) {
              return (
                <div key={table.tableName} className={cn(TILE, 'bg-coat text-on-coat')}>
                  {name}
                  {status}
                </div>
              )
            }
            return (
              <button
                key={table.tableName}
                type="button"
                aria-pressed={table.rlsEnabled}
                onClick={() =>
                  setCoated((prev) =>
                    prev.includes(table.tableName)
                      ? prev.filter((t) => t !== table.tableName)
                      : [...prev, table.tableName]
                  )
                }
                className={cn(TILE, 'hatch coat-fill cursor-pointer')}
              >
                {name}
                {status}
              </button>
            )
          })}
          <div aria-live="polite" className={cn(TILE, 'bg-panel text-white')}>
            <span className="text-[13.75px] font-medium text-panel-muted">Security score</span>
            <span className="flex items-baseline gap-1.5">
              <span
                className={cn(
                  'figure text-[60px] leading-[.9] font-stretch-75%',
                  scoreColor(score)
                )}
              >
                {score}
              </span>
              <span className="text-[13.75px] text-panel-muted">/ 100</span>
            </span>
          </div>
        </div>
        <div className="min-h-[104px] overflow-x-auto rounded-[12px] bg-code-bg px-[18px] py-4 font-mono text-[12.5px] leading-[1.9] text-code-fg shadow-[inset_0_0_0_1px_var(--hairline)]">
          {coated.length === 0 ? (
            <p className="text-panel-muted">
              {bareCount} of {DEMO_RLS_STATUSES.length} demo tables have no row level security.
              <br />
              Click a hatched one to coat it.
            </p>
          ) : (
            coated.map((table) => (
              <div key={table} className="whitespace-nowrap">
                <Kw>ALTER TABLE</Kw> {table} <Kw>ENABLE ROW LEVEL SECURITY</Kw>
                {';'}
              </div>
            ))
          )}
        </div>
      </div>
    </section>
  )
}

const Kw = ({ children }: { children: ReactNode }) => (
  <span className="text-code-key">{children}</span>
)

// ─── Saved connections ───

const HEALTH_BADGE: Record<ConnectionHealth, string> = {
  healthy: 'bg-own text-own-fg',
  degraded: 'bg-warn-soft text-warn-strong',
  unhealthy: 'bg-err-soft text-err-strong',
  checking: 'bg-quiet text-quiet-fg',
}

function Connections({ connections, health, onOpen, onDelete }: LandingPageProps) {
  const broken = connections.filter((c) => health[c.id] === 'unhealthy')
  return (
    <section
      aria-labelledby="connections"
      className="mx-auto flex max-w-[1264px] flex-col gap-4 px-5 pb-20 sm:px-8"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="connections" className="section-title">
          Your connections
        </h2>
        {broken.length > 0 && (
          <Button
            variant="soft"
            size="touch"
            onClick={() => {
              if (window.confirm(`Delete all ${broken.length} connections that fail their check?`))
                for (const c of broken) onDelete(c.id)
            }}
          >
            Delete broken connections
          </Button>
        )}
      </div>
      <ul className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
        {connections.map((c) => {
          const isDemo = c.id === DEMO_CONNECTION_ID
          const status = health[c.id] ?? 'checking'
          return (
            <li key={c.id} className="flex items-center gap-1 rounded-[12px] bg-card pr-2">
              <button
                type="button"
                onClick={() => onOpen(c.id)}
                className="group flex min-w-0 flex-1 items-center gap-3 rounded-[12px] p-4 text-left"
              >
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="flex items-center gap-2">
                    <b className="truncate text-[15px] font-semibold">{c.name}</b>
                    <span
                      className={cn(
                        'shrink-0 rounded-[4px] px-2 py-0.5 text-xs font-semibold capitalize',
                        isDemo ? HEALTH_BADGE.degraded : HEALTH_BADGE[status]
                      )}
                    >
                      {isDemo ? 'Demo' : status}
                    </span>
                  </span>
                  <span className="truncate font-mono text-[11px] text-muted-foreground">
                    {c.supabaseUrl.replace('https://', '')}
                  </span>
                </span>
                <ArrowRight
                  aria-hidden="true"
                  className="size-4 shrink-0 text-muted-foreground group-hover:text-link"
                />
              </button>
              {!isDemo && (
                <Button
                  variant="ghost"
                  size="touch-icon"
                  aria-label={`Delete connection ${c.name}`}
                  onClick={() => {
                    if (window.confirm(`Delete connection "${c.name}"?`)) onDelete(c.id)
                  }}
                >
                  <Trash2 />
                </Button>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

// ─── Panels ───

function Tile({
  title,
  text,
  className,
  children,
}: {
  title: string
  text: string
  className: string
  children?: ReactNode
}) {
  return (
    <article
      className={cn(
        'flex min-w-0 flex-col gap-3 rounded-xl p-6 text-[16px] leading-[1.45] shadow-[inset_0_0_0_1px_var(--hairline)]',
        className
      )}
    >
      <h3 className="text-[22px] leading-[1.2] font-semibold tracking-[-.012em]">{title}</h3>
      <p className="max-w-[480px] opacity-80">{text}</p>
      {children}
    </article>
  )
}

const TRACE_SPANS = [
  { name: 'agent_query', start: 0, ms: 440 },
  { name: 'discover_tables', start: 5, ms: 105 },
  { name: 'inspect_columns', start: 115, ms: 170 },
  { name: 'count_rows', start: 290, ms: 145 },
]

function Panels() {
  return (
    <section
      id="panels"
      className="mx-auto flex max-w-[1264px] scroll-mt-20 flex-col gap-8 px-5 pb-24 sm:px-8"
    >
      <h2 className="display-2 max-w-[760px]">
        Everything the platform exposes, without switching tabs
      </h2>
      <div className="grid grid-flow-row-dense grid-cols-12 gap-5 *:col-span-12">
        <Tile
          title="Schema visualizer"
          text="ER diagrams with automatic layout. Click a table to trace its foreign keys, and see which ones are unprotected."
          className="bg-card lg:col-span-7"
        >
          <MiniSchema />
        </Tile>

        <Tile
          title="RLS inspector"
          text="Every policy, readable inline. Generate new ones, then simulate a query as anon or authenticated before you ship."
          className="bg-coat text-on-coat md:col-span-6 lg:col-span-5"
        >
          <div className="mt-auto flex flex-col gap-2 pt-5 font-mono text-xs">
            {['SELECT', 'UPDATE'].map((op) => (
              <div
                key={op}
                className="flex justify-between gap-3 rounded-[10px] bg-on-coat/10 px-3.5 py-3"
              >
                <b>{op}</b>
                <span>auth.uid() = id</span>
              </div>
            ))}
            <div className="flex justify-between gap-3 rounded-[10px] border-[1.5px] border-dashed border-on-coat/60 px-3.5 py-3">
              <b>DELETE</b>
              <span>no policy</span>
            </div>
          </div>
        </Tile>

        <IcebergTile />

        <Tile
          title="SQL runner, with AI functions"
          text="Classify, extract, embed or translate from a plain select. History, charts and CSV or JSON export included."
          className="bg-code-bg text-code-fg md:col-span-6 lg:col-span-5"
        >
          <div className="mt-auto overflow-x-auto pt-5 font-mono text-[12.5px] leading-[1.8] whitespace-pre">
            <Kw>select</Kw>
            {' id, body,\n  public.ai_classify(\n    body,\n    categories => '}
            <Kw>array</Kw>
            {'[\n      '}
            <span className="text-code-string">{"'praise', 'complaint', 'neutral'"}</span>
            {'\n    ]\n  ) '}
            <Kw>as</Kw>
            {' category\n'}
            <Kw>from</Kw>
            {' feedback;'}
          </div>
        </Tile>

        <Tile
          title="Edge functions"
          text="Forms are built from the function itself, so you never hand-write a payload."
          className="bg-card md:col-span-6 lg:col-span-4"
        >
          <div className="mt-auto flex flex-col gap-2 pt-3 font-mono text-xs">
            <b className="font-semibold">send-notification</b>
            {[
              ['userId', 'required'],
              ['message', 'required'],
              ['channel', 'push'],
            ].map(([field, hint]) => (
              <div key={field} className="flex justify-between gap-2 rounded-lg bg-well p-3">
                <span>{field}</span>
                <span className="text-muted-foreground">{hint}</span>
              </div>
            ))}
          </div>
        </Tile>

        <Tile
          title="Database logs"
          text="RLS errors, missing relations and boot failures, sorted by what broke."
          className="bg-pop text-pop-fg md:col-span-6 lg:col-span-3"
        >
          <div className="mt-auto flex flex-col gap-2.5 pt-5">
            <div className="figure text-[54px] leading-[.9] font-stretch-75%">42501</div>
            <div className="font-mono text-xs leading-[1.6]">
              new row violates row-level security policy for table &quot;posts&quot;
            </div>
          </div>
        </Tile>

        <Tile
          title="Realtime traces"
          text="OpenTelemetry spans from agents and edge functions, streamed as they run. See which step ate the time."
          className="bg-poster text-poster-fg lg:col-span-7"
        >
          <div className="mt-auto flex flex-col gap-2 pt-6 font-mono text-xs">
            {TRACE_SPANS.map((span, i) => (
              <div key={span.name} className="flex items-center gap-3">
                <span className="w-[122px] shrink-0">{span.name}</span>
                <span className="min-w-0 flex-1">
                  <span
                    className={cn('block h-[22px] rounded-[4px]', i === 0 ? 'bg-white' : 'bg-coat')}
                    style={{
                      marginLeft: `${(span.start / TRACE_SPANS[0].ms) * 100}%`,
                      width: `${(span.ms / TRACE_SPANS[0].ms) * 100}%`,
                    }}
                  />
                </span>
                <span className="w-12 shrink-0 text-right">{span.ms}ms</span>
              </div>
            ))}
          </div>
        </Tile>

        <Tile
          title="Data catalog"
          text="Profiles every table, then writes the description nobody got around to."
          className="bg-card md:col-span-6 lg:col-span-5"
        >
          <div className="mt-auto grid grid-cols-2 gap-2 pt-4">
            {[
              ['Row counts', 'per table'],
              ['Null %', 'per column'],
              ['Distinct values', 'per column'],
              ['Min and max', 'per column'],
            ].map(([label, scope]) => (
              <div key={label} className="rounded-[10px] bg-well p-3.5">
                <b className="block text-[15px] font-semibold">{label}</b>
                <span className="text-[13.75px] text-muted-foreground">{scope}</span>
              </div>
            ))}
          </div>
        </Tile>

        <Tile
          title="Storage browser"
          text="Walk buckets and folders. Parquet files open as schema, rows and SQL, right in the tab."
          className="bg-secondary md:col-span-6"
        />
        <Tile
          title="Project dashboard"
          text="Score, latency and index health on one screen. Unused indexes are called out."
          className="bg-card md:col-span-6"
        />
      </div>
    </section>
  )
}

function MiniTable({
  name,
  lines,
  className,
  style,
}: {
  name: string
  lines: [string, string]
  className: string
  style: CSSProperties
}) {
  return (
    <div
      className={cn(
        'absolute h-[88px] w-[164px] rounded-[10px] p-3.5 font-mono text-xs leading-[1.7]',
        className
      )}
      style={style}
    >
      <b>{name}</b>
      <br />
      {lines[0]}
      <br />
      {lines[1]}
    </div>
  )
}

function MiniSchema() {
  return (
    <div className="mt-auto overflow-x-auto pt-3">
      <div className="relative h-[236px] w-[624px]">
        <svg
          role="img"
          aria-label="comments and likes point to posts, and posts points to users"
          viewBox="0 0 624 236"
          className="absolute inset-0 fill-none stroke-edge stroke-2"
        >
          <defs>
            <marker
              id="mini-arrow"
              orient="auto"
              markerWidth="5"
              markerHeight="5"
              refX="4"
              refY="2"
            >
              <path d="M0 0 4 2 0 4Z" className="fill-edge stroke-none" />
            </marker>
          </defs>
          <path d="M168 44H208V118H246" markerEnd="url(#mini-arrow)" />
          <path d="M208 192V118" />
          <path d="M168 192H208" className="stroke-bad-text" strokeDasharray="5 5" />
          <path d="M412 118H454" markerEnd="url(#mini-arrow)" />
        </svg>
        <MiniTable
          name="comments"
          lines={['post_id', 'user_id']}
          className="bg-well"
          style={{ left: 0, top: 0 }}
        />
        <MiniTable
          name="likes"
          lines={['RLS off', '0 policies']}
          className="hatch"
          style={{ left: 0, top: 148 }}
        />
        <MiniTable
          name="posts"
          lines={['id', 'user_id']}
          className="bg-coat text-on-coat"
          style={{ left: 248, top: 74 }}
        />
        <MiniTable
          name="users"
          lines={['id', 'email']}
          className="bg-well"
          style={{ left: 456, top: 74 }}
        />
      </div>
    </div>
  )
}

const SCAN = "iceberg_scan('s3://demo-lake/orders')"

const ICEBERG_QUERIES: {
  label: string
  sql: [string, string][]
  head: string[]
  rows: string[][]
}[] = [
  {
    label: 'Preview rows',
    sql: [
      ['select', 'order_id, country, amount'],
      ['from', SCAN],
      ['limit', '4;'],
    ],
    head: ['order_id', 'country', 'amount'],
    rows: [
      ['1001', 'AU', '42.00'],
      ['1002', 'DE', '18.50'],
      ['1003', 'AU', '96.00'],
      ['1004', 'US', '27.00'],
    ],
  },
  {
    label: 'Total by country',
    sql: [
      ['select', 'country, count(*) as orders, sum(amount) as total'],
      ['from', SCAN],
      ['group by', 'country'],
      ['order by', 'total desc;'],
    ],
    head: ['country', 'orders', 'total'],
    rows: [
      ['AU', '2', '138.00'],
      ['US', '1', '27.00'],
      ['DE', '1', '18.50'],
    ],
  },
  {
    label: 'Read the schema',
    sql: [
      ['describe select', '*'],
      ['from', `${SCAN};`],
    ],
    head: ['column_name', 'column_type', 'null'],
    rows: [
      ['order_id', 'BIGINT', 'YES'],
      ['country', 'VARCHAR', 'YES'],
      ['amount', 'DECIMAL(10,2)', 'YES'],
    ],
  },
]

function IcebergTile() {
  const [picked, setPicked] = useState(0)
  const query = ICEBERG_QUERIES[picked]
  return (
    <article className="flex flex-wrap gap-x-10 gap-y-6 rounded-xl bg-poster p-6 text-poster-fg">
      <div className="flex min-w-0 flex-[1_1_min(340px,100%)] flex-col gap-3">
        <h3 className="text-[22px] leading-[1.2] font-semibold tracking-[-.012em]">Iceberg</h3>
        <p className="max-w-[440px] text-[16px] leading-[1.45]">
          Query Apache Iceberg tables with DuckDB WASM. S3-compatible storage, and rows never pass
          through a server.
        </p>
        {/* biome-ignore lint/a11y/useSemanticElements: a fieldset would need a visible legend */}
        <div
          role="group"
          aria-label="Pick an Iceberg query"
          className="mt-auto flex flex-wrap gap-2 pt-3"
        >
          {ICEBERG_QUERIES.map((q, i) => (
            <button
              key={q.label}
              type="button"
              aria-pressed={i === picked}
              onClick={() => setPicked(i)}
              className="min-h-11 rounded-lg bg-white/14 px-[18px] text-[15px] font-semibold hover:bg-white/20 focus-visible:outline-white aria-pressed:bg-white aria-pressed:text-[#171717]"
            >
              {q.label}
            </button>
          ))}
        </div>
        <span className="text-[13.75px]">Sample data. Pick a query to run it.</span>
      </div>
      <div className="flex min-w-0 flex-[1.4_1_min(460px,100%)] flex-col gap-2 font-mono text-xs">
        <div className="min-h-[120px] overflow-x-auto rounded-[10px] bg-code-bg p-4 leading-[1.8] whitespace-nowrap text-code-fg">
          {query.sql.map(([keyword, rest]) => (
            <div key={keyword}>
              <Kw>{keyword}</Kw> {rest}
            </div>
          ))}
        </div>
        <div aria-live="polite" className="min-h-[192px] rounded-[10px] bg-black/24 p-2">
          <table className="w-full table-fixed text-left">
            <thead>
              <tr>
                {query.head.map((h) => (
                  <th key={h} scope="col" className="px-2.5 py-2 font-semibold break-words">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {query.rows.map((row) => (
                <tr key={row[0]} className="border-t border-white/18">
                  {row.map((value, i) => (
                    <td key={query.head[i]} className="px-2.5 py-2 break-words">
                      {value}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </article>
  )
}

function RunLocally() {
  return (
    <section id="local" className="border-y border-sidebar-border bg-band text-white">
      <div className="mx-auto flex max-w-[1264px] flex-wrap items-center gap-12 px-5 py-20 sm:px-8">
        <div className="flex min-w-0 flex-[1_1_min(440px,100%)] flex-col gap-5">
          <h2 className="display-2">Production keys? Run it on your machine</h2>
          <p className="max-w-[500px] text-[16.5px] leading-[1.6] text-pretty text-[#c7c7c7]">
            Supacoat has no server-side database. Connections stay in this browser tab and clear
            when you close it, but the API routes still see your keys in transit, so keep service
            role keys out of the hosted version. It is MIT licensed and needs no environment
            variables.
          </p>
          <div>
            <Button variant="coat" size="touch" asChild>
              <a href={REPO_URL}>View on GitHub</a>
            </Button>
          </div>
        </div>
        <div className="min-w-0 flex-[1_1_min(460px,100%)] overflow-x-auto rounded-xl bg-deep p-7 font-mono text-[13px] leading-[2.1] whitespace-nowrap text-code-fg">
          {[`git clone ${REPO_URL}`, 'cd supacoat', 'bun install', 'bun dev'].map((command) => (
            <div key={command}>
              <span className="text-coat">$</span> {command}
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}
