export type SchemaItem =
  | { kind: 'table'; name: string }
  | { kind: 'column'; name: string; table: string }
  | { kind: 'function'; name: string }

/** Postgres reserved words: these need quotes when used as names. */
const RESERVED = new Set(
  `all analyse analyze and any array as asc asymmetric authorization between binary both case cast
  check collate collation column concurrently constraint create cross current_catalog current_date
  current_role current_schema current_time current_timestamp current_user default deferrable desc
  distinct do else end except false fetch for foreign freeze from full grant group having ilike in
  initially inner intersect into is isnull join lateral leading left like limit localtime
  localtimestamp natural not notnull null offset on only or order outer overlaps placing primary
  references returning right select session_user similar some symmetric table tablesample then to
  trailing true union unique user using variadic verbose when where window with`.split(/\s+/)
)
/** Words that take a name next without a comma, on top of the reserved ones. */
const TAKES_NAME = new Set(['by', 'set', 'update', 'delete', 'insert', 'explain', 'values'])

export function quoteIdentifier(name: string): string {
  return /^[a-z_][a-z0-9_$]*$/.test(name) && !RESERVED.has(name)
    ? name
    : `"${name.replace(/"/g, '""')}"`
}

const NAME = String.raw`(?:"(?:[^"]|"")+"|[a-z_][\w$]*)`
/** A whole query of the shape this file writes: plain columns from one table. */
const SIMPLE_SELECT = new RegExp(
  String.raw`^(\s*select\s+)(\*|${NAME}(?:\s*,\s*${NAME})*)(\s+from\s+(?:public\.)?(${NAME})(?:\s+limit\s+\d+)?\s*;?\s*)$`,
  'i'
)

const isName = (word: string | undefined) =>
  !!word &&
  !/^\d/.test(word) &&
  !RESERVED.has(word.toLowerCase()) &&
  !TAKES_NAME.has(word.toLowerCase())

/** Add a clicked table, column or function to the query so the result still reads as SQL. */
export function insertFromSchema(
  query: string,
  start: number,
  end: number,
  item: SchemaItem
): { query: string; caret: number } {
  const name = quoteIdentifier(item.name)

  if (!query.trim()) {
    if (item.kind === 'function') {
      const call = `select public.${name}(`
      return { query: `${call});`, caret: call.length }
    }
    const list = item.kind === 'column' ? name : '*'
    const table = quoteIdentifier(item.kind === 'column' ? item.table : item.name)
    const select = `select ${list}`
    return { query: `${select}\nfrom public.${table}\nlimit 100;`, caret: select.length }
  }

  const simple = item.kind === 'column' ? SIMPLE_SELECT.exec(query) : null
  if (simple && item.kind === 'column' && simple[4] === quoteIdentifier(item.table)) {
    const [, select, list, rest] = simple
    const names: string[] = list === '*' ? [] : (list.match(new RegExp(NAME, 'gi')) ?? [])
    const head = select + (names.includes(name) ? list : [...names, name].join(', '))
    return { query: head + rest, caret: head.length }
  }

  let before = query.slice(0, start)
  const after = query.slice(end)
  const afterDot = before.endsWith('.')
  const text = item.kind === 'column' || afterDot ? name : `public.${name}`
  const inserted = item.kind === 'function' ? `${text}()` : text

  const lastWord = /([\w$]+|"|\*)[ \t]*$/.exec(before)?.[1]
  let lead = ''
  if (lastWord && (lastWord === '"' || lastWord === '*' || isName(lastWord))) {
    before = before.trimEnd()
    lead = ', '
  } else if (before && !/[\s(.]$/.test(before)) {
    lead = ' '
  }

  const nextWord = /^\s*([\w$]+|")/.exec(after)?.[1]
  const touchesNext = /^[\w$"]/.test(after)
  let tail = ''
  if (touchesNext) tail = nextWord === '"' || isName(nextWord) ? ', ' : ' '

  const head = before + lead + inserted
  return {
    query: head + tail + after,
    caret: item.kind === 'function' ? head.length - 1 : head.length,
  }
}
