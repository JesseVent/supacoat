/// <reference types="bun-types" />
import { expect, test } from 'bun:test'
import { describeSnapshot, type FileRow, groupManifests } from './iceberg-layers'

const row = (over: Partial<FileRow>): FileRow => ({
  manifest_path: 's3://wh/t/metadata/a-m0.avro',
  manifest_sequence_number: 1n,
  manifest_content: 'DATA',
  status: 'ADDED',
  file_path: 's3://wh/t/data/one.parquet',
  record_count: 5n,
  ...over,
})

test('groups files by manifest, newest first, and marks what the snapshot added', () => {
  const groups = groupManifests(
    [
      row({}),
      row({ file_path: 's3://wh/t/data/two.parquet' }),
      row({
        manifest_path: 's3://wh/t/metadata/b-m0.avro',
        manifest_sequence_number: 2n,
        file_path: 's3://wh/t/data/three.parquet',
      }),
      row({
        manifest_path: 's3://wh/t/metadata/c-m0.avro',
        manifest_sequence_number: 2n,
        manifest_content: 'DELETE',
        file_path: 's3://wh/t/data/x-deletes.parquet',
      }),
    ],
    2
  )
  expect(groups.map((g) => g.name)).toEqual(['b-m0.avro', 'c-m0.avro', 'a-m0.avro'])
  expect(groups.map((g) => g.files.map((f) => f.kind))).toEqual([
    ['added'],
    ['delete'],
    ['carried', 'carried'],
  ])
  expect(groups[0].files[0].rows).toBe(5)
})

test('drops files the snapshot no longer reads', () => {
  expect(groupManifests([row({ status: 'DELETED' })], 1)).toEqual([])
})

test('describes a commit without claiming more than the summary says', () => {
  const base = {
    sequence: 1,
    timestampMs: 0,
    operation: 'append',
    manifestList: null,
    totalRecords: 10,
    totalDataFiles: 1,
    addedRecords: null,
    addedDataFiles: null,
    deletedRecords: null,
    deletedDataFiles: null,
    addedDeleteFiles: null,
    maskedRecords: null,
  }
  expect(describeSnapshot({ ...base, addedRecords: 1200, addedDataFiles: 1 })).toBe(
    'Added 1,200 rows in 1 file'
  )
  expect(describeSnapshot({ ...base, addedRecords: 0 })).toBe('Added no rows')
  expect(
    describeSnapshot({
      ...base,
      operation: 'replace',
      addedDataFiles: 2,
      deletedDataFiles: 4,
      addedRecords: 9,
      deletedRecords: 9,
    })
  ).toBe('Compacted 4 files into 2, no rows changed')
  expect(
    describeSnapshot({ ...base, operation: 'delete', addedDeleteFiles: 1, maskedRecords: 312 })
  ).toBe('Masked 312 rows with 1 delete file, no data rewritten')
  expect(describeSnapshot({ ...base, operation: 'overwrite' })).toBe('No commit summary recorded')
})
