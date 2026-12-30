import type { IcebergSnapshot } from '@/lib/supabase-types'

/** A row of DuckDB's iceberg_metadata(). Counts arrive as bigint. */
export interface FileRow {
  manifest_path: string
  manifest_sequence_number: bigint | number
  manifest_content: string
  status: string
  file_path: string
  record_count: bigint | number
}

export interface LayerFile {
  path: string
  rows: number
  kind: 'added' | 'carried' | 'delete'
  /** Sequence number of the commit that wrote the file. */
  sequence: number
  /** Only the demo knows sizes: iceberg_metadata() does not return them. */
  bytes?: number
}

export interface LayerManifest {
  name: string
  sequence: number
  files: LayerFile[]
}

export const baseName = (path: string) => path.slice(path.lastIndexOf('/') + 1)

/** The files one snapshot reads, by manifest, newest manifest first. */
export function groupManifests(rows: FileRow[], snapshotSequence: number | null): LayerManifest[] {
  const byPath = new Map<string, LayerManifest>()
  for (const row of rows) {
    if (row.status === 'DELETED') continue
    const sequence = Number(row.manifest_sequence_number)
    let manifest = byPath.get(row.manifest_path)
    if (!manifest) {
      manifest = { name: baseName(row.manifest_path), sequence, files: [] }
      byPath.set(row.manifest_path, manifest)
    }
    manifest.files.push({
      path: row.file_path,
      rows: Number(row.record_count),
      sequence,
      kind:
        row.manifest_content === 'DELETE'
          ? 'delete'
          : // v1 tables report sequence 0 for everything, which says nothing about age.
            sequence > 0 && sequence === snapshotSequence && row.status === 'ADDED'
            ? 'added'
            : 'carried',
    })
  }
  return [...byPath.values()].sort((a, b) => b.sequence - a.sequence)
}

const count = (n: number, noun: string) =>
  `${n.toLocaleString('en-US')} ${noun}${n === 1 ? '' : 's'}`

/** One plain sentence for a commit, from the counts in its summary. */
export function describeSnapshot(s: IcebergSnapshot): string {
  if (s.operation === 'append' && s.addedRecords !== null) {
    if (s.addedRecords === 0) return 'Added no rows'
    const files = s.addedDataFiles ? ` in ${count(s.addedDataFiles, 'file')}` : ''
    return `Added ${count(s.addedRecords, 'row')}${files}`
  }
  if (s.addedDeleteFiles) {
    const masked = s.maskedRecords === null ? 'rows' : count(s.maskedRecords, 'row')
    const rewritten = s.addedDataFiles || s.deletedDataFiles ? '' : ', no data rewritten'
    return `Masked ${masked} with ${count(s.addedDeleteFiles, 'delete file')}${rewritten}`
  }
  if (s.operation === 'replace' && s.addedDataFiles !== null && s.deletedDataFiles !== null) {
    const same = s.addedRecords !== null && s.addedRecords === s.deletedRecords
    return `Compacted ${count(s.deletedDataFiles, 'file')} into ${s.addedDataFiles}${same ? ', no rows changed' : ''}`
  }
  const parts = [
    s.addedRecords ? `added ${count(s.addedRecords, 'row')}` : '',
    s.deletedRecords ? `removed ${count(s.deletedRecords, 'row')}` : '',
  ].filter(Boolean)
  if (parts.length === 0) return 'No commit summary recorded'
  const text = parts.join(' and ')
  return text[0].toUpperCase() + text.slice(1)
}

export interface IcebergColumn {
  name: string
  type: string
  nullable: boolean
}

/** Current-snapshot stats read off the table metadata the catalog already returns. */
export interface IcebergTableStats {
  rowCount: number | null
  dataFiles: number | null
  sizeBytes: number | null
  lastUpdatedMs: number | null
  snapshotCount: number | null
  formatVersion: number | null
  partitionFields: string[]
  location: string | null
}

export interface IcebergTable {
  namespace: string
  name: string
  fullName: string // DuckDB view name (created lazily on first select)
  location: string // Iceberg metadata-location (S3 URL)
  schema: IcebergColumn[] // from catalog API — no DuckDB manifest reads needed
  viewReady: boolean // true once the DuckDB view has been created
  stats: IcebergTableStats
  snapshots: IcebergSnapshot[] // oldest first
}

export function formatBytes(bytes: number | null): string {
  if (bytes === null) return '—'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let n = bytes
  let i = 0
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024
    i++
  }
  return `${n < 10 && i > 0 ? n.toFixed(1) : Math.round(n)} ${units[i]}`
}
