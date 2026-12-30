'use client'

import { Loader2 } from 'lucide-react'
import { type ReactNode, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  baseName,
  describeSnapshot,
  formatBytes,
  type IcebergTable,
  type LayerFile,
  type LayerManifest,
} from '@/lib/iceberg-layers'
import { cn } from '@/lib/utils'

const OPERATION: Record<string, string> = {
  append: 'Append',
  replace: 'Replace',
  delete: 'Delete',
  overwrite: 'Overwrite',
}

const FILE_KIND: Record<LayerFile['kind'], { swatch: string; label: string }> = {
  added: { swatch: 'bg-coat', label: 'Added by this snapshot' },
  carried: { swatch: 'bg-own', label: 'Carried over' },
  delete: { swatch: 'hatch shadow-[inset_0_0_0_1px_var(--bad-text)]', label: 'Delete file' },
}

/** Past this many the squares stop being readable, and a big table can have thousands. */
const MAX_FILES = 400

const formatDay = (ms: number) =>
  new Date(ms).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' })

const plural = (n: number, noun: string) =>
  `${n.toLocaleString('en-US')} ${noun}${n === 1 ? '' : 's'}`

function Layer({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap gap-x-5 gap-y-1.5 border-t border-border py-3.5">
      <h3 className="w-[116px] shrink-0 text-[14.5px] leading-[1.4] font-bold">{title}</h3>
      <div className="flex min-w-0 flex-[1_1_320px] flex-col gap-1">{children}</div>
    </div>
  )
}

const Path = ({ children }: { children: ReactNode }) => (
  <span className="font-mono text-xs leading-[1.6] break-all">{children}</span>
)
const Note = ({ children }: { children: ReactNode }) => (
  <span className="text-[13.75px] text-muted-foreground">{children}</span>
)

export function IcebergLayers({
  table,
  loadManifests,
  onQuery,
}: {
  table: IcebergTable
  /** Files read by one snapshot. Must be stable between renders. */
  loadManifests: (table: IcebergTable, snapshotIndex: number) => Promise<LayerManifest[]>
  onQuery: (snapshotIndex: number) => void
}) {
  const { snapshots } = table
  const [picked, setPicked] = useState(snapshots.length - 1)
  const [filePath, setFilePath] = useState<string | null>(null)
  const [manifests, setManifests] = useState<LayerManifest[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  // biome-ignore lint/correctness/useExhaustiveDependencies: the table object is replaced when its view is ready; its location is its identity
  useEffect(() => {
    if (picked < 0) return
    let cancelled = false
    setManifests(null)
    setError(null)
    loadManifests(table, picked).then(
      (result) => !cancelled && setManifests(result),
      (err: unknown) => !cancelled && setError(err instanceof Error ? err.message : String(err))
    )
    return () => {
      cancelled = true
    }
  }, [table.location, picked, loadManifests])

  const snapshot = snapshots[picked]
  if (!snapshot) {
    return (
      <p className="text-[14.5px] text-muted-foreground">
        This table has no snapshots yet. The first write will create one.
      </p>
    )
  }

  const isCurrent = picked === snapshots.length - 1
  const topRows = Math.max(1, ...snapshots.map((s) => s.totalRecords ?? 0))
  const files = (manifests ?? []).flatMap((m) => m.files)
  const file = files.find((f) => f.path === filePath) ?? files[0]
  const writtenBy = file && snapshots.find((s) => s.sequence === file.sequence)
  const partition = table.stats.partitionFields.join(', ')

  let budget = MAX_FILES
  const visible = (manifests ?? []).flatMap((m) => {
    if (budget <= 0) return []
    const shown = m.files.slice(0, budget)
    budget -= shown.length
    return [{ ...m, files: shown }]
  })

  return (
    <div className="flex flex-col gap-[18px]">
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2.5">
          <div aria-live="polite" className="flex min-w-0 flex-col gap-0.5">
            <h2 className="section-title leading-[1.3]">
              {OPERATION[snapshot.operation] ?? 'Commit'}, {formatDay(snapshot.timestampMs)}
              {isCurrent && ' (current)'}
            </h2>
            <span className="text-[14.5px] text-muted-foreground">
              {describeSnapshot(snapshot)}.
              {snapshot.totalRecords !== null &&
                ` ${plural(snapshot.totalRecords, 'row')}${snapshot.totalDataFiles === null ? '' : ` in ${plural(snapshot.totalDataFiles, 'data file')}`} after it.`}
            </span>
          </div>
          <Button variant="coat" size="touch" onClick={() => onQuery(picked)}>
            Query this snapshot
          </Button>
        </div>
        {/* biome-ignore lint/a11y/useSemanticElements: a fieldset would need a visible legend */}
        <div
          role="group"
          aria-label="Snapshots, oldest first. Bar height is total rows."
          className="flex h-[104px] items-end gap-1.5 overflow-x-auto"
        >
          {snapshots.map((s, i) => (
            <button
              // biome-ignore lint/suspicious/noArrayIndexKey: history is append-only, index is the identity
              key={i}
              type="button"
              aria-pressed={i === picked}
              aria-label={`${OPERATION[s.operation] ?? 'Commit'}, ${formatDay(s.timestampMs)}, ${s.totalRecords === null ? 'row count unknown' : plural(s.totalRecords, 'row')}`}
              onClick={() => {
                setPicked(i)
                setFilePath(null)
              }}
              className="group flex h-full min-w-2 flex-1 items-end"
            >
              <span
                className="block w-full rounded-[4px] bg-own group-hover:bg-coat-hover group-aria-pressed:bg-coat"
                style={{ height: `${Math.max(4, ((s.totalRecords ?? 0) / topRows) * 100)}%` }}
              />
            </button>
          ))}
        </div>
        <div className="flex justify-between text-[13.75px] text-muted-foreground">
          <span>{formatDay(snapshots[0].timestampMs)}</span>
          <span>Rows after each commit</span>
          <span>
            {snapshots.length > 1 && formatDay(snapshots[snapshots.length - 1].timestampMs)}
          </span>
        </div>
      </div>

      <div className="flex flex-col">
        <Layer title="Catalog">
          <Path>
            {table.namespace}.{table.name}
          </Path>
          <Note>Holds one pointer: the current metadata file.</Note>
        </Layer>
        <Layer title="Metadata file">
          <Path>metadata/{baseName(table.location)}</Path>
          <Note>
            Schema with {plural(table.schema.length, 'column')},{' '}
            {partition ? `partition field ${partition}` : 'no partition field'}, and the list of{' '}
            {plural(snapshots.length, 'snapshot')}.
          </Note>
        </Layer>
        <Layer title="Manifest list">
          <Path>
            {snapshot.manifestList ? `metadata/${baseName(snapshot.manifestList)}` : 'Not recorded'}
          </Path>
          {manifests && (
            <Note>
              {manifests.length > 0
                ? `This snapshot reads ${plural(manifests.length, 'manifest')}.`
                : 'Empty. No manifests yet.'}
            </Note>
          )}
        </Layer>
        <Layer title="Manifests and data files">
          {error ? (
            <p role="alert" className="text-[14.5px] break-words text-bad-text">
              Could not read the manifests. {error}
            </p>
          ) : !manifests ? (
            <p className="flex items-center gap-2 text-[14.5px] text-muted-foreground">
              <Loader2 className="size-4 animate-spin" /> Reading manifests from S3…
            </p>
          ) : (
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap gap-2">
                {visible.map((m) => (
                  <div
                    key={m.name}
                    className="flex max-w-full flex-col gap-[7px] rounded-lg bg-well px-2.5 pt-2 pb-2.5"
                  >
                    <span className="max-w-[220px] truncate font-mono text-[11px] text-muted-foreground">
                      {m.name}
                    </span>
                    <span className="flex flex-wrap gap-1">
                      {m.files.map((f) => (
                        <button
                          key={f.path}
                          type="button"
                          aria-pressed={f.path === file?.path}
                          aria-label={`${FILE_KIND[f.kind].label}, ${plural(f.rows, 'row')}`}
                          onClick={() => setFilePath(f.path)}
                          className={cn(
                            'size-8 rounded-[5px] aria-pressed:outline-2 aria-pressed:outline-offset-2 aria-pressed:outline-foreground',
                            FILE_KIND[f.kind].swatch
                          )}
                        />
                      ))}
                    </span>
                  </div>
                ))}
              </div>
              {files.length > MAX_FILES && (
                <Note>
                  Showing the newest {MAX_FILES} of {plural(files.length, 'file')}.
                </Note>
              )}
              <div className="flex flex-wrap gap-x-5 gap-y-1.5 text-[13.75px] text-muted-foreground">
                {Object.values(FILE_KIND).map((kind) => (
                  <span key={kind.label} className="inline-flex items-center gap-2">
                    <span
                      aria-hidden="true"
                      className={cn('size-3.5 rounded-[3px]', kind.swatch)}
                    />
                    {kind.label}
                  </span>
                ))}
              </div>
              <div
                aria-live="polite"
                className="flex flex-col gap-1 rounded-lg bg-code-bg px-3.5 py-3 text-code-fg"
              >
                {file ? (
                  <>
                    <Path>{file.path.replace(/^.*?\/(?=data\/)/, '')}</Path>
                    <span className="text-[13.75px] text-panel-muted">
                      {[
                        `${plural(file.rows, 'row')}${file.kind === 'delete' ? ' masked' : ''}`,
                        file.bytes === undefined ? '' : formatBytes(file.bytes),
                        writtenBy ? `written ${formatDay(writtenBy.timestampMs)}` : '',
                      ]
                        .filter(Boolean)
                        .join(', ')}
                    </span>
                  </>
                ) : (
                  <span className="text-[13.75px] text-panel-muted">
                    No data files. The first append will create one.
                  </span>
                )}
              </div>
            </div>
          )}
        </Layer>
      </div>
    </div>
  )
}
