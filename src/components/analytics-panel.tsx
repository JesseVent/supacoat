'use client'

import { ChevronRight, Loader2 } from 'lucide-react'
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { IcebergLayers } from '@/components/iceberg-layers'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { apiFetch } from '@/lib/api-auth'
import {
  createDemoCatalog,
  DEMO_BENCHMARK,
  DEMO_WAREHOUSE,
  type DemoIcebergTable,
} from '@/lib/demo-iceberg'
import {
  type FileRow,
  formatBytes,
  groupManifests,
  type IcebergColumn,
  type IcebergTable,
  type IcebergTableStats,
} from '@/lib/iceberg-layers'
import { extractProjectRef, type SupabaseConnection } from '@/lib/supabase-types'
import { cn } from '@/lib/utils'
import { useSupabaseStore } from '@/store/supabase-store'

// ─── Types ───

/** Iceberg FDW settings read back off the connected project (see /api/iceberg/config). */
interface ProjectIcebergConfig {
  server: string
  warehouse: string
  catalogUri: string | null
  s3KeyId: string
  s3Secret: string
}

interface QueryResult {
  columns: string[]
  rows: Record<string, unknown>[]
}

interface ColumnProfile {
  name: string
  type: string
  nullPercent: number
  distinct: number
  min: string
  max: string
}

const TABS = ['Layers', 'Preview', 'Profile', 'SQL', 'Benchmark'] as const
type Tab = (typeof TABS)[number]

interface BenchResult {
  label: string
  pgMs: number | null
  icebergMs: number | null
  pgError?: string
  icebergError?: string
}

const BENCH_QUERIES: { label: string; sql: (t: string) => string }[] = [
  { label: 'COUNT(*)', sql: (t) => `SELECT COUNT(*) FROM ${t}` },
  { label: 'Sample 100', sql: (t) => `SELECT * FROM ${t} LIMIT 100` },
  { label: 'Sample 1 000', sql: (t) => `SELECT * FROM ${t} LIMIT 1000` },
  { label: 'Sample 5 000', sql: (t) => `SELECT * FROM ${t} LIMIT 5000` },
]

// ─── DuckDB singleton ───

let dbInstance: import('@duckdb/duckdb-wasm').AsyncDuckDB | null = null
let dbInitPromise: Promise<import('@duckdb/duckdb-wasm').AsyncDuckDB> | null = null

async function getDuckDB() {
  if (dbInstance) return dbInstance
  if (dbInitPromise) return dbInitPromise
  dbInitPromise = (async () => {
    const duckdb = await import('@duckdb/duckdb-wasm')
    const bundles = duckdb.getJsDelivrBundles()
    const bundle = await duckdb.selectBundle(bundles)
    const workerUrl = URL.createObjectURL(
      new Blob([`importScripts("${bundle.mainWorker!}");`], { type: 'text/javascript' })
    )
    const worker = new Worker(workerUrl)
    const logger = new duckdb.ConsoleLogger(duckdb.LogLevel.WARNING)
    const db = new duckdb.AsyncDuckDB(logger, worker)
    await db.instantiate(bundle.mainModule, bundle.pthreadWorker)
    URL.revokeObjectURL(workerUrl)
    dbInstance = db
    return db
  })()
  return dbInitPromise
}

const EMPTY_STATS: IcebergTableStats = {
  rowCount: null,
  dataFiles: null,
  sizeBytes: null,
  lastUpdatedMs: null,
  snapshotCount: null,
  formatVersion: null,
  partitionFields: [],
  location: null,
}

function formatCount(n: number | null): string {
  return n === null ? '—' : n.toLocaleString()
}

/** Tile-sized number: 6,714,200 → 6.7M, so a big warehouse doesn't overflow the card. */
function formatCompact(n: number | null): string {
  if (n === null) return '—'
  return n < 1000
    ? String(n)
    : Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n)
}

function formatAge(ms: number | null): string {
  if (!ms) return '—'
  const mins = Math.round((Date.now() - ms) / 60000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hours = Math.round(mins / 60)
  if (hours < 24) return `${hours}h ago`
  return `${Math.round(hours / 24)}d ago`
}

function formatCell(val: unknown): string {
  if (val === null || val === undefined) return 'NULL'
  if (typeof val === 'bigint') return val.toString()
  if (val instanceof Date) return val.toISOString()
  if (typeof val === 'object') return JSON.stringify(val)
  return String(val)
}

/** Column stats worked out from rows already in memory, so profiling costs no S3 reads. */
function profileRows(columns: IcebergColumn[], rows: Record<string, unknown>[]): ColumnProfile[] {
  if (rows.length === 0) return []
  return columns.map((c) => {
    const values = rows.map((r) => r[c.name]).filter((v) => v !== null && v !== undefined)
    const isNumeric = values.every((v) => typeof v === 'number' || typeof v === 'bigint')
    const sorted = [...values].sort((a, b) => {
      const [x, y] = isNumeric ? [Number(a), Number(b)] : [formatCell(a), formatCell(b)]
      return x < y ? -1 : x > y ? 1 : 0
    })
    return {
      name: c.name,
      type: c.type,
      nullPercent: Math.round(((rows.length - values.length) / rows.length) * 100),
      distinct: new Set(values.map(formatCell)).size,
      min: sorted.length > 0 ? formatCell(sorted[0]) : 'None',
      max: sorted.length > 0 ? formatCell(sorted[sorted.length - 1]) : 'None',
    }
  })
}

const literal = (value: string) => `'${value.replace(/'/g, "''")}'`

// ─── Component ───

const LS_KEY = 'iceberg-settings'

function readLsSettings() {
  if (typeof window === 'undefined') return {}
  try {
    return JSON.parse(sessionStorage.getItem(LS_KEY) ?? '{}') as {
      s3KeyId?: string
      warehouse?: string
    }
  } catch {
    return {}
  }
}

function saveLsSettings(vals: { s3KeyId: string; warehouse: string }) {
  try {
    sessionStorage.setItem(LS_KEY, JSON.stringify(vals))
  } catch {}
}

export function AnalyticsPanel({
  connection,
  isDemoMode = false,
}: {
  connection: SupabaseConnection | null
  isDemoMode?: boolean
}) {
  const updateConnection = useSupabaseStore((s) => s.updateConnection)

  const [phase, setPhase] = useState<'idle' | 'connecting' | 'connected' | 'error'>('idle')
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const resolveField = (
    connVal: string | null | undefined,
    envVal: string | undefined,
    lsVal?: string | undefined
  ) => connVal || envVal || lsVal || ''

  const ls = readLsSettings()
  const [s3KeyId, setS3KeyId] = useState(
    resolveField(connection?.s3KeyId, process.env.NEXT_PUBLIC_S3_KEY_ID, ls.s3KeyId)
  )
  const [s3Secret, setS3Secret] = useState(
    resolveField(connection?.s3Secret, process.env.NEXT_PUBLIC_S3_SECRET)
  )
  const [warehouse, setWarehouse] = useState(
    resolveField(connection?.s3Warehouse, process.env.NEXT_PUBLIC_S3_WAREHOUSE, ls.warehouse)
  )

  // Name of the foreign server the credentials came from, when the project supplied them
  // instead of the user typing them.
  const [sourcedFromProject, setSourcedFromProject] = useState<string | null>(null)

  const [tables, setTables] = useState<IcebergTable[]>([])
  const [selectedTable, setSelectedTable] = useState<IcebergTable | null>(null)
  const [tab, setTab] = useState<Tab>('Layers')

  // Sync form fields when the active connection changes
  const prevConnId = useRef<string | undefined>(connection?.id)
  useEffect(() => {
    if (connection?.id === prevConnId.current) return
    prevConnId.current = connection?.id
    const ls2 = readLsSettings()
    setS3KeyId(resolveField(connection?.s3KeyId, process.env.NEXT_PUBLIC_S3_KEY_ID, ls2.s3KeyId))
    setS3Secret(resolveField(connection?.s3Secret, process.env.NEXT_PUBLIC_S3_SECRET))
    setWarehouse(
      resolveField(connection?.s3Warehouse, process.env.NEXT_PUBLIC_S3_WAREHOUSE, ls2.warehouse)
    )
    setPhase('idle')
    setTables([])
    setSelectedTable(null)
  }, [connection?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const [tableSchema, setTableSchema] = useState<IcebergColumn[]>([])
  const [previewData, setPreviewData] = useState<QueryResult | null>(null)
  const [profileData, setProfileData] = useState<ColumnProfile[]>([])
  const [isLoadingTable, setIsLoadingTable] = useState(false)
  // Opening a second table while the first is still loading must not show the first one's rows.
  const openTableRef = useRef<string | null>(null)

  const [sql, setSql] = useState('')
  const [sqlResult, setSqlResult] = useState<QueryResult | null>(null)
  const [sqlError, setSqlError] = useState<string | null>(null)
  const [isRunning, setIsRunning] = useState(false)

  const [benchPgTable, setBenchPgTable] = useState('')
  const [benchResults, setBenchResults] = useState<BenchResult[]>([])
  const [isBenchmarking, setIsBenchmarking] = useState(false)

  const connRef = useRef<import('@duckdb/duckdb-wasm').AsyncDuckDBConnection | null>(null)
  const connectingRef = useRef(false)

  // Demo Mode: a sample catalog, no DuckDB and no network.
  const demoId = isDemoMode ? connection?.id : undefined
  useEffect(() => {
    if (!demoId) return
    setTables(createDemoCatalog())
    setWarehouse(DEMO_WAREHOUSE)
    setPhase('connected')
  }, [demoId])

  const projectRef = connection ? extractProjectRef(connection.supabaseUrl) : ''
  // Supabase storage S3 endpoint — use the storage subdomain (same host as the Iceberg catalog)
  const s3Endpoint = `${projectRef}.storage.supabase.co/storage/v1/s3`

  // `creds` lets a caller connect with values it just fetched, without waiting a render
  // for the form state to catch up. `source` names the foreign server they came from.
  const connect = useCallback(
    async (creds?: { s3KeyId: string; s3Secret: string; warehouse: string; source: string }) => {
      if (!connection) return
      if (isDemoMode) {
        setPhase('connected')
        return
      }
      const keyId = creds?.s3KeyId ?? s3KeyId
      const secret = creds?.s3Secret ?? s3Secret
      const bucket = creds?.warehouse ?? warehouse
      const fromProject = creds?.source ?? sourcedFromProject
      if (!keyId || !secret || !bucket) {
        toast.error('Enter S3 credentials and warehouse name')
        return
      }
      if (connectingRef.current) return
      connectingRef.current = true

      setPhase('connecting')
      setErrorMsg(null)

      // Credentials the project already holds stay there — copying them into localStorage
      // would widen their blast radius for nothing.
      if (!fromProject) {
        updateConnection(connection.id, { s3KeyId: keyId, s3Secret: secret, s3Warehouse: bucket })
        saveLsSettings({ s3KeyId: keyId, warehouse: bucket })
      }

      try {
        // Discover tables via Iceberg REST catalog (server-side, avoids CORS + S3 glob fragility).
        // Pass both serviceRoleKey and accessToken — the route prefers a real eyJ... JWT and will
        // fall back to fetching one via the Management API when the key is opaque (sb_secret_...).
        const catalogRes = await fetch('/api/iceberg/tables', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            supabaseUrl: connection.supabaseUrl,
            serviceRoleKey: connection.serviceRoleKey,
            accessToken: connection.accessToken,
            warehouse: bucket,
          }),
        })

        if (!catalogRes.ok) {
          const err = (await catalogRes.json()) as { error?: string; catalogUrl?: string }
          throw new Error(
            `Iceberg catalog error: ${err.error ?? catalogRes.statusText}${err.catalogUrl ? ` (${err.catalogUrl})` : ''}`
          )
        }

        const { tables: catalogTables } = (await catalogRes.json()) as {
          tables: Array<{
            namespace: string
            name: string
            metadataLocation: string
            schema: Array<{ name: string; type: string; nullable: boolean }>
            stats?: Partial<IcebergTableStats>
            snapshots?: IcebergTable['snapshots']
          }>
        }

        if (catalogTables.length === 0) {
          throw new Error(
            `No Iceberg tables found in warehouse "${bucket}". Verify the analytics bucket name and that tables have been created.`
          )
        }

        // Set up DuckDB WASM with S3 credentials for data reads
        const db = await getDuckDB()
        const conn = await db.connect()
        connRef.current = conn

        await conn.query(`INSTALL httpfs; LOAD httpfs;`)
        await conn.query(`INSTALL iceberg; LOAD iceberg;`)

        await conn.query(`
        CREATE OR REPLACE SECRET supabase_s3 (
          TYPE S3,
          KEY_ID '${keyId}',
          SECRET '${secret}',
          ENDPOINT '${s3Endpoint}',
          URL_STYLE 'path'
        );
      `)

        // Build table list from catalog metadata — no DuckDB view creation yet.
        // Views are created lazily in selectTable() to avoid reading manifests for
        // every table at connect time.
        const tableList: IcebergTable[] = catalogTables.map((t) => ({
          namespace: t.namespace,
          name: t.name,
          fullName: `${t.namespace}_${t.name}`.replace(/[^a-z0-9_]/gi, '_'),
          location: t.metadataLocation,
          schema: (t.schema ?? []) as IcebergColumn[],
          viewReady: false,
          stats: { ...EMPTY_STATS, ...t.stats },
          snapshots: t.snapshots ?? [],
        }))

        setTables(tableList)

        setSelectedTable(null)
        setPhase('connected')
        toast.success(
          `Connected, ${tableList.length} table${tableList.length !== 1 ? 's' : ''} found`
        )
      } catch (err) {
        setPhase('error')
        const msg = err instanceof Error ? err.message : String(err)
        setErrorMsg(msg)
        toast.error('Connection failed')
      } finally {
        connectingRef.current = false
      }
    },
    [
      connection,
      isDemoMode,
      s3KeyId,
      s3Secret,
      warehouse,
      sourcedFromProject,
      s3Endpoint,
      updateConnection,
    ]
  )

  // On mount and whenever the connection changes: connect with whatever credentials we
  // already have, else ask the project for them. A project with an Iceberg FDW keeps the
  // warehouse and S3 keys itself, so there is nothing to prompt for.
  const bootstrapRef = useRef<string | null>(null)
  useEffect(() => {
    if (!connection || isDemoMode || phase !== 'idle') return
    if (bootstrapRef.current === connection.id) return
    bootstrapRef.current = connection.id

    if (s3KeyId && s3Secret && warehouse) {
      connect()
      return
    }
    if (!connection.accessToken) return

    let cancelled = false
    void (async () => {
      try {
        const res = await apiFetch('/api/iceberg/config', connection, {})
        if (!res.ok || cancelled) return
        const { configs } = (await res.json()) as { configs?: ProjectIcebergConfig[] }
        const cfg = configs?.[0]
        if (!cfg || cancelled) return
        setWarehouse(cfg.warehouse)
        setS3KeyId(cfg.s3KeyId)
        setS3Secret(cfg.s3Secret)
        setSourcedFromProject(cfg.server)
        void connect({
          s3KeyId: cfg.s3KeyId,
          s3Secret: cfg.s3Secret,
          warehouse: cfg.warehouse,
          source: cfg.server,
        })
      } catch {
        // No project-side config — the form below asks for the values instead.
      }
    })()
    return () => {
      cancelled = true
    }
  }, [connection, isDemoMode, phase, s3KeyId, s3Secret, warehouse, connect])

  const selectTable = useCallback(
    async (table: IcebergTable) => {
      openTableRef.current = table.location
      setSelectedTable(table)
      setTab('Layers')
      setTableSchema(table.schema)
      setSql(`SELECT *\nFROM "${table.fullName}"\nLIMIT 50;`)
      setSqlResult(null)
      setSqlError(null)
      setBenchPgTable('')
      setBenchResults([])
      if (isDemoMode) {
        const { rows } = table as DemoIcebergTable
        const columns = table.schema.map((c) => c.name)
        setPreviewData({ columns, rows })
        setProfileData(profileRows(table.schema, rows))
        return
      }
      if (!connRef.current) return
      setIsLoadingTable(true)
      setPreviewData(null)
      setProfileData([])

      try {
        const conn = connRef.current
        const view = `"${table.fullName}"`

        // Create the DuckDB view on first access (lazy — avoids manifest reads at connect time).
        if (!table.viewReady) {
          await conn.query(
            `CREATE OR REPLACE VIEW ${view} AS SELECT * FROM iceberg_scan('${table.location.replace(/'/g, "''")}');`
          )
          setTables((prev) =>
            prev.map((t) => (t.fullName === table.fullName ? { ...t, viewReady: true } : t))
          )
        }

        // Schema — use catalog metadata when available (zero extra S3 reads).
        // Fall back to DESCRIBE only if the catalog didn't return fields.
        let cols: IcebergColumn[] = table.schema.length > 0 ? table.schema : []
        if (cols.length === 0) {
          const descResult = await conn.query(`DESCRIBE ${view};`)
          cols = descResult.toArray().map((r) => {
            const row = r.toJSON()
            return {
              name: String(row.column_name ?? row.Field ?? ''),
              type: String(row.column_type ?? row.Type ?? ''),
              nullable: String(row.null ?? row.Null ?? 'YES').toUpperCase() !== 'NO',
            }
          })
        }
        if (openTableRef.current !== table.location) return
        setTableSchema(cols)

        // Preview — one page only (LIMIT 100 from the view, reads at most one data file)
        const previewResult = await conn.query(`SELECT * FROM ${view} LIMIT 100;`)
        const previewRows = previewResult.toArray().map((r) => r.toJSON())
        if (openTableRef.current !== table.location) return
        const previewCols = Object.keys(previewRows[0] ?? {})
        setPreviewData({ columns: previewCols, rows: previewRows })

        // Profile — computed entirely from the in-memory sample; zero additional S3 reads.
        setProfileData(profileRows(cols, previewRows))
      } catch (err) {
        toast.error(
          `Failed to load ${table.name}: ${err instanceof Error ? err.message : String(err)}`
        )
      } finally {
        if (openTableRef.current === table.location) setIsLoadingTable(false)
      }
    },
    [isDemoMode]
  )

  const runSql = useCallback(async () => {
    if (!sql.trim()) return
    if (isDemoMode) {
      setSqlResult(previewData && { ...previewData, rows: previewData.rows.slice(0, 5) })
      return
    }
    if (!connRef.current) return
    setIsRunning(true)
    setSqlError(null)
    setSqlResult(null)
    try {
      const result = await connRef.current.query(sql)
      const rows = result.toArray().map((r) => r.toJSON())
      const columns = Object.keys(rows[0] ?? {})
      setSqlResult({ columns, rows })
    } catch (err) {
      setSqlError(err instanceof Error ? err.message : String(err))
    } finally {
      setIsRunning(false)
    }
  }, [sql, isDemoMode, previewData])

  const runBenchmark = useCallback(async () => {
    if (isDemoMode) {
      setBenchResults(
        BENCH_QUERIES.map(({ label }) => ({
          label,
          pgMs: DEMO_BENCHMARK[label][0],
          icebergMs: DEMO_BENCHMARK[label][1],
        }))
      )
      return
    }
    if (!connRef.current || !connection || !selectedTable) return
    const pgTable = benchPgTable.trim() || selectedTable.name
    const icebergTable = `"${selectedTable.fullName}"`

    setIsBenchmarking(true)
    setBenchResults([])

    const results: BenchResult[] = []

    for (const q of BENCH_QUERIES) {
      const pgSql = q.sql(pgTable)
      const icebergSql = q.sql(icebergTable)

      // Postgres via Management API
      let pgMs: number | null = null
      let pgError: string | undefined
      try {
        const t0 = performance.now()
        const res = await apiFetch('/api/sql', connection, { query: pgSql })
        const data = await res.json()
        pgMs = performance.now() - t0
        if (!data.success) {
          pgMs = null
          pgError = data.error ?? 'Query failed'
        }
      } catch (err) {
        pgError = err instanceof Error ? err.message : String(err)
      }

      // Iceberg via DuckDB WASM
      let icebergMs: number | null = null
      let icebergError: string | undefined
      try {
        const t0 = performance.now()
        await connRef.current.query(icebergSql)
        icebergMs = performance.now() - t0
      } catch (err) {
        icebergError = err instanceof Error ? err.message : String(err)
      }

      results.push({ label: q.label, pgMs, icebergMs, pgError, icebergError })
      setBenchResults([...results]) // stream results in as they complete
    }

    setIsBenchmarking(false)
  }, [connection, isDemoMode, selectedTable, benchPgTable])

  // Exact snapshot ids per table. They are 64-bit, so they are only ever handled as text.
  const snapshotIdsRef = useRef(new Map<string, string[]>())

  const loadSnapshotIds = useCallback(async (table: IcebergTable): Promise<string[]> => {
    const cached = snapshotIdsRef.current.get(table.location)
    if (cached) return cached
    if (!connRef.current) throw new Error('Not connected.')
    const result = await connRef.current.query(
      `SELECT snapshot_id::VARCHAR AS id, manifest_list FROM iceberg_snapshots(${literal(table.location)});`
    )
    const byManifestList = new Map(
      result.toArray().map((r) => [String(r.manifest_list), String(r.id)])
    )
    const ids = table.snapshots.map((s) => byManifestList.get(s.manifestList ?? '') ?? '')
    snapshotIdsRef.current.set(table.location, ids)
    return ids
  }, [])

  const loadManifests = useCallback(
    async (table: IcebergTable, index: number) => {
      if (isDemoMode) return (table as DemoIcebergTable).layers[index]
      const id = (await loadSnapshotIds(table))[index]
      if (!id) throw new Error('DuckDB does not list this snapshot.')
      const result = await connRef.current!.query(
        `SELECT manifest_path, manifest_sequence_number, manifest_content, status, file_path, record_count
         FROM iceberg_metadata(${literal(table.location)}, snapshot_from_id => ${id});`
      )
      return groupManifests(
        result.toArray().map((r) => r.toJSON() as FileRow),
        table.snapshots[index].sequence
      )
    },
    [isDemoMode, loadSnapshotIds]
  )

  const querySnapshot = async (table: IcebergTable, index: number) => {
    if (index < table.snapshots.length - 1) {
      try {
        const ids = isDemoMode
          ? (table as DemoIcebergTable).snapshotIds
          : await loadSnapshotIds(table)
        if (!ids[index]) throw new Error('DuckDB does not list this snapshot.')
        setSql(
          `SELECT *\nFROM iceberg_scan(\n  ${literal(table.location)},\n  snapshot_from_id => ${ids[index]}\n)\nLIMIT 50;`
        )
      } catch (err) {
        toast.error(err instanceof Error ? err.message : String(err))
        return
      }
    } else {
      setSql(`SELECT *\nFROM "${table.fullName}"\nLIMIT 50;`)
    }
    setSqlResult(null)
    setTab('SQL')
  }

  // ─── Render ───

  if (!connection) {
    return <p className="text-[14.5px] text-muted-foreground">No connection selected.</p>
  }

  if (phase === 'connecting') {
    return (
      <p className="flex items-center gap-2 text-[14.5px] text-muted-foreground">
        <Loader2 className="size-4 animate-spin" />
        Reading the Iceberg catalog…
      </p>
    )
  }

  if (phase !== 'connected') {
    return (
      <div className="flex flex-wrap gap-5">
        <section className="flex min-w-0 flex-[1_1_min(380px,100%)] flex-col gap-4 rounded-xl bg-poster p-8 text-poster-fg">
          <h1 className="panel-title">Connect an analytics bucket</h1>
          <p className="max-w-[420px] text-[16.5px] leading-[1.6]">
            If the project has an Iceberg foreign server, Supacoat reads the warehouse and keys from
            its vault and you skip this form. Keys you type here stay in this browser tab until you
            close it.
          </p>
        </section>
        <form
          className={cn(CARD, 'flex flex-[1_1_min(420px,100%)] flex-col gap-[18px] p-8')}
          onSubmit={(e) => {
            e.preventDefault()
            // Typed values are the user's own from here on, not the project vault's.
            setSourcedFromProject(null)
            void connect({ s3KeyId, s3Secret, warehouse, source: '' })
          }}
        >
          {phase === 'error' && errorMsg && (
            <p
              role="alert"
              className="rounded-lg bg-err-soft px-4 py-3 text-[14.5px] break-words text-err-strong"
            >
              {errorMsg}
            </p>
          )}
          <Field id="iceberg-warehouse" label="Warehouse (analytics bucket name)">
            <Input
              id="iceberg-warehouse"
              value={warehouse}
              onChange={(e) => setWarehouse(e.target.value)}
              placeholder="omop-iceberg"
              className={FIELD}
            />
          </Field>
          <Field id="iceberg-key" label="S3 access key ID">
            <Input
              id="iceberg-key"
              value={s3KeyId}
              onChange={(e) => setS3KeyId(e.target.value)}
              placeholder="9d3634df..."
              className={FIELD}
            />
          </Field>
          <Field id="iceberg-secret" label="S3 secret access key">
            <Input
              id="iceberg-secret"
              type="password"
              autoComplete="off"
              value={s3Secret}
              onChange={(e) => setS3Secret(e.target.value)}
              className={FIELD}
            />
          </Field>
          <span className="font-mono text-[11.5px] break-all text-muted-foreground">
            {s3Endpoint}
          </span>
          <div className="flex flex-wrap gap-3">
            <Button type="submit" variant="coat" size="touch">
              Connect
            </Button>
            {tables.length > 0 && (
              <Button
                type="button"
                variant="soft"
                size="touch"
                onClick={() => setPhase('connected')}
              >
                Cancel
              </Button>
            )}
          </div>
        </form>
      </div>
    )
  }

  if (!selectedTable) {
    return (
      <IcebergOverview
        tables={tables}
        warehouse={warehouse}
        catalogHost={`${projectRef}.storage.supabase.co`}
        keySource={
          isDemoMode || sourcedFromProject
            ? 'Keys from project vault'
            : 'Keys from this browser tab'
        }
        onChangeKeys={() => setPhase('idle')}
        onRefresh={() => void connect()}
        onSelect={selectTable}
      />
    )
  }

  const { stats } = selectedTable
  const facts: [string, ReactNode][] = [
    ['Size', formatBytes(stats.sizeBytes)],
    ['Data files', formatCount(stats.dataFiles)],
    ['Columns', tableSchema.length],
    ['Snapshots', formatCount(stats.snapshotCount)],
    ['Format', stats.formatVersion === null ? '—' : `v${stats.formatVersion}`],
    ['Last commit', formatAge(stats.lastUpdatedMs)],
  ]
  const slowest = Math.max(1, ...benchResults.flatMap((r) => [r.pgMs ?? 0, r.icebergMs ?? 0]))

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3.5">
        <button
          type="button"
          onClick={() => {
            openTableRef.current = null
            setSelectedTable(null)
          }}
          className="min-h-8 self-start text-[14.5px] font-semibold text-link hover:underline"
        >
          All tables in {warehouse}
        </button>
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
          <div className="flex min-w-0 flex-col gap-2">
            <h1 className="panel-title">{selectedTable.name}</h1>
            <span className="font-mono text-xs break-all text-muted-foreground">
              {stats.location ?? `${selectedTable.namespace}.${selectedTable.name}`}
            </span>
          </div>
          {/* biome-ignore lint/a11y/useSemanticElements: a fieldset would need a visible legend */}
          <div
            role="group"
            aria-label="Table view"
            className="flex flex-wrap gap-1 rounded-[10px] bg-card p-1"
          >
            {TABS.map((t) => (
              <button
                key={t}
                type="button"
                aria-pressed={tab === t}
                onClick={() => setTab(t)}
                className="min-h-11 rounded-lg px-4 text-sm font-semibold text-muted-foreground aria-pressed:bg-nav-active aria-pressed:text-nav-active-fg"
              >
                {t}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-stretch gap-5">
        <aside className="flex min-w-0 flex-[1_1_220px] flex-col gap-5 self-start rounded-xl bg-poster p-6 text-poster-fg">
          <div className="flex flex-col gap-1.5">
            <span className="figure text-[56px] font-stretch-75%">
              {formatCompact(stats.rowCount)}
            </span>
            <span className="text-[14.5px]">rows in the current snapshot</span>
          </div>
          <dl className="flex flex-col gap-2.5 text-[14.5px]">
            {facts.map(([term, value]) => (
              <div key={term} className="flex justify-between gap-3">
                <dt>{term}</dt>
                <dd className="font-semibold">{value}</dd>
              </div>
            ))}
          </dl>
          <div className="flex flex-col gap-1 border-t border-white/35 pt-4 text-[13.75px]">
            <span>Partition field</span>
            <b className="font-mono text-[11px] tracking-[-.02em] break-all">
              {stats.partitionFields.join(', ') || 'None'}
            </b>
          </div>
        </aside>

        <section
          className={cn(
            CARD,
            'flex min-h-[520px] flex-[999_1_min(540px,100%)] flex-col gap-[18px]'
          )}
        >
          {tab === 'Layers' && (
            <IcebergLayers
              key={selectedTable.location}
              table={selectedTable}
              loadManifests={loadManifests}
              onQuery={(index) => void querySnapshot(selectedTable, index)}
            />
          )}

          {(tab === 'Preview' || tab === 'Profile') && isLoadingTable && (
            <p className="flex items-center gap-2 text-[14.5px] text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              Reading rows from S3…
            </p>
          )}

          {tab === 'Preview' && !isLoadingTable && (
            <>
              <p className="text-[14.5px] text-muted-foreground">
                {previewData?.rows.length
                  ? `${previewData.rows.length} sampled rows, ${previewData.columns.length} columns.`
                  : 'No rows to show.'}
              </p>
              {previewData && previewData.rows.length > 0 && (
                <ResultTable
                  result={previewData}
                  types={new Map(tableSchema.map((c) => [c.name, c.type]))}
                />
              )}
            </>
          )}

          {tab === 'Profile' && !isLoadingTable && (
            <ProfileTable profile={profileData} sampleSize={previewData?.rows.length ?? 0} />
          )}

          {tab === 'SQL' && (
            <>
              <div className="flex flex-col gap-2.5">
                <label htmlFor="iceberg-sql" className="text-[14.5px] font-semibold">
                  Query in DuckDB
                </label>
                <textarea
                  id="iceberg-sql"
                  rows={7}
                  spellCheck={false}
                  value={sql}
                  onChange={(e) => {
                    setSql(e.target.value)
                    setSqlResult(null)
                  }}
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') void runSql()
                  }}
                  className="w-full resize-y rounded-[10px] border border-field-line bg-code-bg p-4 font-mono text-[13px] leading-[1.8] text-code-fg"
                />
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <span className="text-[13.75px] text-muted-foreground">
                    {isDemoMode && sqlResult
                      ? 'Sample result. The demo does not run your SQL.'
                      : 'Runs in this tab. Rows never pass through a server.'}
                  </span>
                  <Button
                    variant="coat"
                    size="touch"
                    onClick={runSql}
                    disabled={isRunning || isLoadingTable}
                  >
                    {(isRunning || isLoadingTable) && <Loader2 className="animate-spin" />}
                    Run query
                  </Button>
                </div>
              </div>
              {sqlError && (
                <p
                  role="alert"
                  className="rounded-lg bg-err-soft px-4 py-3 font-mono text-xs break-words text-err-strong"
                >
                  {sqlError}
                </p>
              )}
              {sqlResult &&
                (sqlResult.rows.length > 0 ? (
                  <ResultTable result={sqlResult} />
                ) : (
                  <p className="text-[14.5px] text-muted-foreground">The query returned no rows.</p>
                ))}
            </>
          )}

          {tab === 'Benchmark' && (
            <>
              <div className="flex flex-wrap items-end justify-between gap-3.5">
                <div className="max-w-[360px] flex-[1_1_260px]">
                  <Field id="iceberg-pg-table" label="Postgres table to compare">
                    <Input
                      id="iceberg-pg-table"
                      value={benchPgTable}
                      onChange={(e) => setBenchPgTable(e.target.value)}
                      placeholder={selectedTable.name}
                      className={FIELD}
                    />
                  </Field>
                </div>
                <Button
                  variant="coat"
                  size="touch"
                  onClick={runBenchmark}
                  disabled={isBenchmarking || isLoadingTable}
                >
                  {isBenchmarking && <Loader2 className="animate-spin" />}
                  {benchResults.length > 0 ? 'Run again' : 'Run benchmark'}
                </Button>
              </div>
              {isDemoMode && benchResults.length > 0 && (
                <p className="text-[13.75px] text-muted-foreground">Sample timings.</p>
              )}
              <div className="flex flex-col gap-5">
                {BENCH_QUERIES.map(({ label }) => {
                  const r = benchResults.find((b) => b.label === label)
                  const pg = r?.pgMs ?? null
                  const iceberg = r?.icebergMs ?? null
                  const both = pg !== null && iceberg !== null
                  return (
                    <div key={label} className="flex flex-wrap items-center gap-x-4 gap-y-2">
                      <b className="w-[110px] shrink-0 text-[14.5px]">{label}</b>
                      <div className="flex min-w-0 flex-[1_1_320px] flex-col gap-[5px] font-mono text-xs">
                        <BenchBar
                          name="Postgres"
                          ms={pg}
                          error={r?.pgError}
                          max={slowest}
                          isFaster={both && pg < iceberg}
                        />
                        <BenchBar
                          name="Iceberg"
                          ms={iceberg}
                          error={r?.icebergError}
                          max={slowest}
                          isFaster={both && iceberg < pg}
                        />
                      </div>
                    </div>
                  )
                })}
              </div>
              <p className="mt-auto rounded-[10px] bg-warn-soft px-4 py-3.5 text-[14.5px] leading-normal text-warn-strong">
                Not a fair race. Postgres times include the trip through the Management API. Iceberg
                times cover only DuckDB in this tab and its S3 reads. Small queries will flatter
                Iceberg.
              </p>
            </>
          )}
        </section>
      </div>
    </div>
  )
}

// ─── Pieces ───

const CARD = 'min-w-0 rounded-xl bg-card p-6 shadow-[inset_0_0_0_1px_var(--hairline)]'
const FIELD = 'h-12 px-3.5 font-mono text-sm md:text-sm'
const TH = 'border-b border-border py-[9px] pr-4 text-left align-baseline font-semibold'
const TD = 'border-b border-border py-[9px] pr-4 group-last:border-0'

function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-[14.5px] font-semibold">
        {label}
      </label>
      {children}
    </div>
  )
}

function ResultTable({ result, types }: { result: QueryResult; types?: Map<string, string> }) {
  return (
    <div className="max-h-[560px] overflow-auto">
      <table className="border-separate border-spacing-0 font-mono text-xs whitespace-nowrap">
        <thead className="sticky top-0 bg-card">
          <tr>
            {result.columns.map((c) => (
              <th key={c} scope="col" className={TH}>
                {c}
                {types && (
                  <span className="block font-normal text-muted-foreground">{types.get(c)}</span>
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {result.rows.map((row, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: query rows have no identity
            <tr key={i} className="group">
              {result.columns.map((c) => (
                <td key={c} className={cn(TD, 'max-w-[280px] truncate')}>
                  {formatCell(row[c])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function ProfileTable({ profile, sampleSize }: { profile: ColumnProfile[]; sampleSize: number }) {
  if (profile.length === 0)
    return <p className="text-[14.5px] text-muted-foreground">No rows to profile.</p>
  return (
    <>
      <p className="text-[14.5px] text-muted-foreground">
        Worked out from the {sampleSize} rows already loaded, so profiling costs no extra S3 reads.
      </p>
      <div className="overflow-x-auto">
        <table className="w-full border-separate border-spacing-0 text-xs whitespace-nowrap">
          <thead className="text-[13.75px]">
            <tr>
              <th scope="col" className={TH}>
                Column
              </th>
              <th scope="col" className={TH}>
                Type
              </th>
              <th scope="col" className={cn(TH, 'w-1/5')}>
                Null
              </th>
              {['Distinct', 'Min', 'Max'].map((h) => (
                <th key={h} scope="col" className={cn(TH, 'text-right')}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="font-mono">
            {profile.map((c) => (
              <tr key={c.name} className="group">
                <th scope="row" className={cn(TD, 'text-left font-normal')}>
                  {c.name}
                </th>
                <td className={cn(TD, 'text-muted-foreground')}>{c.type}</td>
                <td className={TD}>
                  <span className="flex items-center gap-2.5">
                    <span className="h-2.5 min-w-11 flex-1 rounded-[3px] bg-track">
                      <span
                        className="block h-2.5 rounded-[3px] bg-amber"
                        style={{ width: `${c.nullPercent}%` }}
                      />
                    </span>
                    <span className="w-9 text-right">{c.nullPercent}%</span>
                  </span>
                </td>
                {[c.distinct, c.min, c.max].map((value, i) => (
                  <td
                    // biome-ignore lint/suspicious/noArrayIndexKey: fixed three columns
                    key={i}
                    className={cn(TD, 'max-w-[180px] truncate text-right')}
                  >
                    {value}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}

function BenchBar({
  name,
  ms,
  error,
  max,
  isFaster,
}: {
  name: string
  ms: number | null
  error?: string
  max: number
  isFaster: boolean
}) {
  return (
    <div className="flex items-center gap-3">
      <span className="w-[74px] shrink-0 text-muted-foreground">{name}</span>
      {error ? (
        <span className="min-w-0 flex-1 truncate text-bad-text" title={error}>
          {error}
        </span>
      ) : (
        <span className="h-[18px] min-w-0 flex-1 rounded-[4px] bg-well">
          <span
            className={cn(
              'block h-full rounded-[4px] transition-[width] duration-[360ms]',
              isFaster ? 'bg-coat' : 'bg-bar-muted'
            )}
            style={{ width: `${((ms ?? 0) / max) * 100}%` }}
          />
        </span>
      )}
      <span className="w-[62px] shrink-0 text-right">
        {ms === null
          ? error
            ? 'Failed'
            : 'Not run'
          : ms < 1000
            ? `${ms.toFixed(0)} ms`
            : `${(ms / 1000).toFixed(2)} s`}
      </span>
    </div>
  )
}

// ─── Overview (landing screen once connected, before a table is picked) ───

function sumStat(
  tables: IcebergTable[],
  key: 'rowCount' | 'sizeBytes' | 'dataFiles' | 'snapshotCount'
): number | null {
  const vals = tables.map((t) => t.stats[key]).filter((v): v is number => v !== null)
  return vals.length === 0 ? null : vals.reduce((a, b) => a + b, 0)
}

const SORTS = {
  rows: (t: IcebergTable) => t.stats.rowCount ?? -1,
  size: (t: IcebergTable) => t.stats.sizeBytes ?? -1,
  age: (t: IcebergTable) => t.stats.lastUpdatedMs ?? -1,
}
type SortKey = keyof typeof SORTS

function IcebergOverview({
  tables,
  warehouse,
  catalogHost,
  keySource,
  onChangeKeys,
  onRefresh,
  onSelect,
}: {
  tables: IcebergTable[]
  warehouse: string
  catalogHost: string
  keySource: string
  onChangeKeys: () => void
  onRefresh: () => void
  onSelect: (t: IcebergTable) => void
}) {
  const [sort, setSort] = useState<SortKey>('rows')
  const rows = [...tables].sort((a, b) => SORTS[sort](b) - SORTS[sort](a))
  const largest = Math.max(1, ...tables.map((t) => t.stats.sizeBytes ?? 0))
  const namespaces = [...new Set(tables.map((t) => t.namespace))].sort()
  const versions = [...new Set(tables.map((t) => t.stats.formatVersion).filter(Boolean))].sort()

  const totals = [
    {
      value: formatCompact(tables.length),
      label: 'tables',
      note:
        namespaces.length <= 3
          ? `in ${namespaces.join(' and ')}`
          : `in ${namespaces.length} namespaces`,
    },
    {
      value: formatCompact(sumStat(tables, 'snapshotCount')),
      label: 'snapshots',
      note: 'one per commit',
    },
    {
      value: formatCompact(sumStat(tables, 'dataFiles')),
      label: 'data files',
      note: `${formatBytes(sumStat(tables, 'sizeBytes'))} in S3`,
    },
    {
      value: formatCompact(sumStat(tables, 'rowCount')),
      label: 'rows',
      note: 'in the current snapshots',
    },
  ]

  const sortable = (key: SortKey, label: string) => (
    <button
      type="button"
      aria-pressed={sort === key}
      onClick={() => setSort(key)}
      className="min-h-8 font-semibold text-muted-foreground hover:text-foreground aria-pressed:text-link aria-pressed:underline aria-pressed:underline-offset-4"
    >
      {label}
    </button>
  )

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
        <div className="flex min-w-0 flex-col gap-2">
          <h1 className="panel-title">{warehouse || 'Analytics bucket'}</h1>
          <span className="font-mono text-xs break-all text-muted-foreground">
            {catalogHost}/storage/v1/iceberg
          </span>
          <span className="text-[14.5px] text-muted-foreground">
            Apache Iceberg REST catalog
            {versions.length > 0 && `, table format ${versions.map((v) => `v${v}`).join(' and ')}`}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="mr-2 text-[13.75px] text-muted-foreground">{keySource}</span>
          <Button variant="soft" size="touch" onClick={onChangeKeys}>
            Change keys
          </Button>
          <Button variant="soft" size="touch" onClick={onRefresh}>
            Refresh catalog
          </Button>
        </div>
      </div>

      <section
        aria-label="Totals"
        className="flex flex-wrap gap-x-5 gap-y-6 rounded-xl bg-poster p-6 text-poster-fg"
      >
        {totals.map((t, i) => (
          <div key={t.label} className="flex min-w-0 flex-[1_1_150px] justify-between gap-3">
            <div className="flex flex-col gap-1.5">
              <span className="figure text-[48px]">{t.value}</span>
              <b className="text-[15px]">{t.label}</b>
              <span className="text-[13.75px] leading-[1.4]">{t.note}</span>
            </div>
            {i < totals.length - 1 && (
              <ChevronRight
                aria-hidden="true"
                className="hidden size-5 shrink-0 self-center opacity-70 lg:block"
              />
            )}
          </div>
        ))}
      </section>

      <section className={cn(CARD, 'overflow-x-auto px-6 pt-3 pb-4')}>
        <table className="w-full min-w-[860px] border-separate border-spacing-0 text-[14.5px]">
          <thead className="text-[13.75px]">
            <tr>
              <th scope="col" className={TH}>
                Table
              </th>
              <th scope="col" className={TH}>
                Namespace
              </th>
              <th scope="col" className={cn(TH, 'text-right')}>
                {sortable('rows', 'Rows')}
              </th>
              <th scope="col" className={cn(TH, 'w-[18%] pl-3')}>
                {sortable('size', 'Size')}
              </th>
              <th scope="col" className={cn(TH, 'text-right')}>
                Files
              </th>
              <th scope="col" className={cn(TH, 'text-right')}>
                Snapshots
              </th>
              <th scope="col" className={cn(TH, 'pl-3')}>
                Partition field
              </th>
              <th scope="col" className={cn(TH, 'pr-0 text-right')}>
                {sortable('age', 'Last commit')}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((t) => (
              <tr key={`${t.namespace}.${t.name}`} className="group">
                <th scope="row" className={cn(TD, 'text-left font-normal')}>
                  <button
                    type="button"
                    onClick={() => onSelect(t)}
                    className="min-h-8 text-left font-mono text-[12.5px] font-semibold text-link hover:underline"
                  >
                    {t.name}
                  </button>
                </th>
                <td className={TD}>{t.namespace}</td>
                <td className={cn(TD, 'text-right font-mono text-xs')}>
                  {formatCount(t.stats.rowCount)}
                </td>
                <td className={cn(TD, 'pl-3')}>
                  <span className="flex items-center gap-2.5">
                    <span className="h-2.5 min-w-[50px] flex-1 rounded-[3px] bg-track">
                      <span
                        className="block h-2.5 rounded-[3px] bg-coat"
                        style={{ width: `${((t.stats.sizeBytes ?? 0) / largest) * 100}%` }}
                      />
                    </span>
                    <span className="w-[52px] shrink-0 text-right font-mono text-xs">
                      {formatBytes(t.stats.sizeBytes)}
                    </span>
                  </span>
                </td>
                <td className={cn(TD, 'text-right font-mono text-xs')}>
                  {formatCount(t.stats.dataFiles)}
                </td>
                <td className={cn(TD, 'text-right font-mono text-xs')}>
                  {formatCount(t.stats.snapshotCount)}
                </td>
                <td className={cn(TD, 'pl-3 font-mono text-xs')}>
                  {t.stats.partitionFields.join(', ') || 'None'}
                </td>
                <td className={cn(TD, 'pr-0 text-right whitespace-nowrap')}>
                  {formatAge(t.stats.lastUpdatedMs)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  )
}
