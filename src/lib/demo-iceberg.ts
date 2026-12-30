/**
 * Sample Iceberg catalog for Demo Mode: an OMOP warehouse with a believable commit history.
 * Everything is derived from the table below with fixed arithmetic, so it never changes
 * between visits, and rows, files and snapshots always add up.
 */
import type { IcebergColumn, IcebergTable, LayerFile, LayerManifest } from '@/lib/iceberg-layers'
import type { IcebergSnapshot } from '@/lib/supabase-types'

export const DEMO_WAREHOUSE = 'omop-iceberg'

export interface DemoIcebergTable extends IcebergTable {
  /** Manifests read by each snapshot, same order as `snapshots`. */
  layers: LayerManifest[][]
  snapshotIds: string[]
  rows: Record<string, unknown>[]
}

interface Spec {
  name: string
  namespace: 'cdm' | 'vocab'
  rows: number
  bytes: number
  files: number
  hoursAgo: number
  commits: number
  partition?: string
  columns: string
}

const SPECS: Spec[] = [
  {
    name: 'concept_ancestor',
    namespace: 'vocab',
    rows: 5120400,
    bytes: 40265318,
    files: 4,
    hoursAgo: 312,
    commits: 2,
    columns:
      'ancestor_concept_id descendant_concept_id min_levels_of_separation max_levels_of_separation',
  },
  {
    name: 'concept_relationship',
    namespace: 'vocab',
    rows: 3418250,
    bytes: 48234496,
    files: 4,
    hoursAgo: 312,
    commits: 2,
    columns: 'concept_id_1 concept_id_2 valid_start_date valid_end_date',
  },
  {
    name: 'concept',
    namespace: 'vocab',
    rows: 1204600,
    bytes: 61865984,
    files: 3,
    hoursAgo: 312,
    commits: 2,
    columns: 'concept_id concept_code valid_start_date valid_end_date',
  },
  {
    name: 'measurement',
    namespace: 'cdm',
    rows: 842310,
    bytes: 28311552,
    files: 24,
    hoursAgo: 2,
    commits: 14,
    partition: 'measurement_date_month',
    columns:
      'measurement_id person_id measurement_concept_id measurement_date value_as_number unit_concept_id range_low visit_occurrence_id',
  },
  {
    name: 'observation',
    namespace: 'cdm',
    rows: 361204,
    bytes: 11534336,
    files: 24,
    hoursAgo: 2,
    commits: 14,
    partition: 'observation_date_month',
    columns:
      'observation_id person_id observation_concept_id observation_date value_as_number visit_occurrence_id',
  },
  {
    name: 'drug_exposure',
    namespace: 'cdm',
    rows: 118640,
    bytes: 5557452,
    files: 12,
    hoursAgo: 2,
    commits: 14,
    columns:
      'drug_exposure_id person_id drug_concept_id drug_exposure_start_date days_supply quantity visit_occurrence_id',
  },
  {
    name: 'procedure_occurrence',
    namespace: 'cdm',
    rows: 96215,
    bytes: 3879731,
    files: 12,
    hoursAgo: 3,
    commits: 13,
    columns:
      'procedure_occurrence_id person_id procedure_concept_id procedure_date quantity visit_occurrence_id',
  },
  {
    name: 'visit_occurrence',
    namespace: 'cdm',
    rows: 63480,
    bytes: 2726298,
    files: 12,
    hoursAgo: 3,
    commits: 13,
    columns:
      'visit_occurrence_id person_id visit_concept_id visit_start_date visit_end_date care_site_id',
  },
  {
    name: 'condition_occurrence',
    namespace: 'cdm',
    rows: 41872,
    bytes: 1782579,
    files: 12,
    hoursAgo: 3,
    commits: 13,
    columns:
      'condition_occurrence_id person_id condition_concept_id condition_start_date condition_end_date visit_occurrence_id',
  },
  {
    name: 'person',
    namespace: 'cdm',
    rows: 1130,
    bytes: 48128,
    files: 1,
    hoursAgo: 26,
    commits: 1,
    columns: 'person_id gender_concept_id year_of_birth month_of_birth location_id',
  },
  {
    name: 'death',
    namespace: 'cdm',
    rows: 214,
    bytes: 9216,
    files: 1,
    hoursAgo: 26,
    commits: 1,
    columns: 'person_id death_date cause_concept_id',
  },
  {
    name: 'vocabulary',
    namespace: 'vocab',
    rows: 62,
    bytes: 6144,
    files: 1,
    hoursAgo: 312,
    commits: 1,
    columns: 'vocabulary_concept_id vocabulary_version',
  },
  {
    name: 'note',
    namespace: 'cdm',
    rows: 0,
    bytes: 0,
    files: 0,
    hoursAgo: 26,
    commits: 1,
    columns: 'note_id person_id note_date',
  },
]

const HOUR = 36e5
const WEEK = 7 * 24 * HOUR

const columnType = (name: string): string => {
  if (name.endsWith('date')) return 'date'
  if (/number|quantity|range/.test(name)) return 'double'
  if (/code|version/.test(name)) return 'string'
  return /_id/.test(name) ? 'long' : 'int'
}

const CHOICES: Record<string, number[]> = {
  measurement_concept_id: [3004249, 3012888, 3025315, 3036277],
  drug_concept_id: [1503297, 1308216],
  condition_concept_id: [201826, 320128],
  gender_concept_id: [8507, 8532],
  visit_concept_id: [9201, 9202, 9203],
  unit_concept_id: [8876, 9529, 8582],
}

const NULL_PERCENT: Record<string, number> = {
  range_low: 72,
  visit_occurrence_id: 6,
  care_site_id: 18,
  days_supply: 11,
  condition_end_date: 38,
  location_id: 9,
  cause_concept_id: 24,
  unit_concept_id: 4,
}

const two = (n: number) => String(n).padStart(2, '0')
const hex = (n: number) => (((n + 11) * 2654435761) % 4294967296).toString(16).padStart(8, '0')

function cell(column: string, row: number, index: number): string | number | null {
  const h = (row * 7919 + index * 104729 + row * row * 31) % 1000
  if (index === 0) return 100001 + row
  if ((row * 37 + index * 11) % 100 < (NULL_PERCENT[column] ?? 0)) return null
  if (CHOICES[column]) return CHOICES[column][h % CHOICES[column].length]
  if (column.endsWith('date')) return `${2019 + (h % 7)}-${two((h % 12) + 1)}-${two((h % 28) + 1)}`
  if (column === 'person_id') return 1 + (h % 113)
  if (column === 'year_of_birth') return 1931 + (h % 88)
  if (column === 'month_of_birth') return 1 + (h % 12)
  if (/levels|days|quantity/.test(column)) return 1 + (h % 9)
  if (/number|range/.test(column)) return 60 + (h % 900) / 10
  if (/code|version/.test(column)) return `v${h % 90}`
  return 40000 + h * 13
}

const MASKED_ROWS = 312

function buildTable(spec: Spec, now: number): DemoIcebergTable {
  const { commits } = spec
  // Long histories get one compaction and one row-level delete, to show what those look like.
  const isLong = commits >= 10
  const operation = (k: number) =>
    isLong && k === 8 ? 'replace' : isLong && k === commits - 2 ? 'delete' : 'append'

  // Compaction turns four files into two, so write two more than survive.
  const written = spec.files + (isLong ? 2 : 0)
  const weights = Array.from({ length: written }, (_, i) => 60 + ((i * 37) % 50))
  const weightSum = weights.reduce((a, b) => a + b, 0)
  let assigned = 0
  const rowsPerFile = weights.map((w, i) => {
    const rows = i === written - 1 ? spec.rows - assigned : Math.floor((spec.rows * w) / weightSum)
    assigned += rows
    return rows
  })
  const location = `s3://${DEMO_WAREHOUSE}/${spec.namespace}/${spec.name}`
  const file = (id: number, rows: number, sequence: number, isDelete = false): LayerFile => {
    const month = Math.max(0, id < 4 ? Math.floor(id / 2) : id - 2)
    const folder = spec.partition
      ? `${spec.partition}=${2025 + Math.floor(month / 12)}-${two((month % 12) + 1)}/`
      : ''
    return {
      path: `${location}/data/${folder}${hex(id * 97 + rows)}${isDelete ? '-deletes' : ''}.parquet`,
      rows,
      sequence,
      kind: isDelete ? 'delete' : 'carried',
      bytes: isDelete ? 4096 : (spec.bytes * rows) / Math.max(1, spec.rows),
    }
  }

  const appendCount = Array.from({ length: commits }, (_, k) => operation(k)).filter(
    (op) => op === 'append'
  ).length
  const perAppend = Math.floor(written / appendCount)
  let spare = written - perAppend * appendCount
  let next = 0
  let live: LayerManifest[] = []
  const snapshots: IcebergSnapshot[] = []
  const layers: LayerManifest[][] = []

  for (let k = 0; k < commits; k++) {
    const sequence = k + 1
    const op = operation(k)
    const summary: Partial<IcebergSnapshot> = {}
    let added: LayerFile[] = []

    if (op === 'append') {
      const take = perAppend + (spare-- > 0 ? 1 : 0)
      added = rowsPerFile.slice(next, next + take).map((rows, i) => file(next + i, rows, sequence))
      next += take
      summary.addedRecords = added.reduce((n, f) => n + f.rows, 0)
      summary.addedDataFiles = added.length
    } else if (op === 'replace') {
      // The first four files: two months, each written as two small files.
      const small = live.flatMap((m) => m.files).slice(0, 4)
      const gone = new Set(small.map((f) => f.path))
      live = live
        .map((m) => ({ ...m, files: m.files.filter((f) => !gone.has(f.path)) }))
        .filter((m) => m.files.length > 0)
      added = [0, 2].map((i) => file(i, small[i].rows + small[i + 1].rows, sequence))
      const rows = small.reduce((n, f) => n + f.rows, 0)
      Object.assign(summary, {
        addedRecords: rows,
        deletedRecords: rows,
        addedDataFiles: 2,
        deletedDataFiles: 4,
      })
    } else {
      added = [file(5, MASKED_ROWS, sequence, true)]
      summary.addedDeleteFiles = 1
      summary.maskedRecords = MASKED_ROWS
    }

    if (added.length > 0)
      live = [{ name: `${hex(k + 40)}-m0.avro`, sequence, files: added }, ...live]
    const current = live.map((m) => ({
      ...m,
      files: m.files.map((f) =>
        f.kind === 'carried' && f.sequence === sequence ? { ...f, kind: 'added' as const } : f
      ),
    }))
    const data = current.flatMap((m) => m.files).filter((f) => f.kind !== 'delete')
    layers.push(current)
    snapshots.push({
      sequence,
      timestampMs: now - spec.hoursAgo * HOUR - (commits - 1 - k) * WEEK,
      operation: op,
      manifestList: `${location}/metadata/snap-${demoSnapshotId(spec, k)}.avro`,
      totalRecords: data.reduce((n, f) => n + f.rows, 0),
      totalDataFiles: data.length,
      addedRecords: null,
      addedDataFiles: null,
      deletedRecords: null,
      deletedDataFiles: null,
      addedDeleteFiles: null,
      maskedRecords: null,
      ...summary,
    })
  }

  const names = spec.columns.split(' ')
  const schema: IcebergColumn[] = names.map((name, i) => ({
    name,
    type: columnType(name),
    nullable: i > 0,
  }))
  return {
    namespace: spec.namespace,
    name: spec.name,
    fullName: `${spec.namespace}_${spec.name}`,
    location: `${location}/metadata/${String(commits - 1).padStart(5, '0')}-${hex(commits)}.metadata.json`,
    schema,
    viewReady: true,
    stats: {
      rowCount: spec.rows,
      dataFiles: spec.files,
      sizeBytes: spec.bytes,
      lastUpdatedMs: now - spec.hoursAgo * HOUR,
      snapshotCount: commits,
      formatVersion: 2,
      partitionFields: spec.partition ? [spec.partition] : [],
      location,
    },
    snapshots,
    layers,
    snapshotIds: snapshots.map((_, k) => demoSnapshotId(spec, k)),
    rows: Array.from({ length: Math.min(100, spec.rows) }, (_, row) =>
      Object.fromEntries(names.map((name, i) => [name, cell(name, row, i)]))
    ),
  }
}

/** 19 digits, like the real thing. */
function demoSnapshotId(spec: Spec, k: number): string {
  const part = (n: number, digits: number) => String(n).padStart(digits, '0').slice(0, digits)
  return (
    String(1000 + ((k * 7919 + spec.name.length * 613) % 8999)) +
    part((k + 1) * 48271 * spec.name.length, 8) +
    part(1000003 + ((k * 104729) % 8999983), 7)
  )
}

export const createDemoCatalog = (): DemoIcebergTable[] => {
  const now = Date.now()
  return SPECS.map((spec) => buildTable(spec, now))
}

/** Sample timings in ms, matching the panel's benchmark queries. */
export const DEMO_BENCHMARK: Record<string, [postgres: number, iceberg: number]> = {
  'COUNT(*)': [184, 41],
  'Sample 100': [212, 388],
  'Sample 1 000': [240, 402],
  'Sample 5 000': [391, 455],
}
