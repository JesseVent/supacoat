/// <reference types="bun-types" />
import { expect, test } from 'bun:test'
import { createDemoCatalog } from './demo-iceberg'

test('sample tables add up: rows, files and snapshots agree with the stats', () => {
  for (const t of createDemoCatalog()) {
    const last = t.snapshots[t.snapshots.length - 1]
    const files = t.layers[t.layers.length - 1].flatMap((m) => m.files)
    const data = files.filter((f) => f.kind !== 'delete')
    expect(last.totalRecords).toBe(t.stats.rowCount)
    expect(data.length).toBe(t.stats.dataFiles ?? 0)
    expect(t.snapshots.length).toBe(t.stats.snapshotCount ?? 0)
    expect(new Set(files.map((f) => f.path)).size).toBe(files.length)
    expect(new Set(t.snapshotIds).size).toBe(t.snapshotIds.length)
    expect(t.snapshotIds.every((id) => /^\d{19}$/.test(id))).toBe(true)
  }
})
