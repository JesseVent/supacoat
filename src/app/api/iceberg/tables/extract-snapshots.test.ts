/// <reference types="bun-types" />
import { expect, test } from 'bun:test'
import { extractSnapshots } from './metadata'

test('returns the history oldest first with numeric summaries', () => {
  const history = extractSnapshots({
    metadata: {
      snapshots: [
        {
          'snapshot-id': 2,
          'sequence-number': 2,
          'timestamp-ms': 2000,
          'manifest-list': 's3://wh/t/metadata/snap-2.avro',
          summary: {
            operation: 'delete',
            'total-records': '10',
            'total-data-files': '1',
            'added-delete-files': '1',
            'added-position-deletes': '3',
          },
        },
        {
          'snapshot-id': 1,
          'sequence-number': 1,
          'timestamp-ms': 1000,
          'manifest-list': 's3://wh/t/metadata/snap-1.avro',
          summary: { operation: 'append', 'added-records': '10', 'added-data-files': '1' },
        },
      ],
    },
  })
  expect(history.map((s) => s.sequence)).toEqual([1, 2])
  expect(history[0]).toMatchObject({ operation: 'append', addedRecords: 10, totalRecords: null })
  expect(history[1]).toMatchObject({
    operation: 'delete',
    timestampMs: 2000,
    manifestList: 's3://wh/t/metadata/snap-2.avro',
    totalRecords: 10,
    addedDeleteFiles: 1,
    maskedRecords: 3,
  })
})

test('a table with no snapshots or no metadata has no history', () => {
  expect(extractSnapshots({ metadata: { snapshots: [] } })).toEqual([])
  expect(extractSnapshots({})).toEqual([])
})
