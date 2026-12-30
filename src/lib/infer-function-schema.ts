/**
 * Reads an edge function's source and lists the inputs it uses, as `@param` notes.
 * shortcut: pattern matching, not a parser. Unusual code gives a partial list, which the
 * user can edit; move to the TypeScript parser if that happens often.
 */

interface Input {
  type: string
  required: boolean
  values: string[]
}

// Only the request: `response.json()` is another service's answer, not an input.
const BODY = String.raw`\(?\s*await\s+(?:\w+\.)?(?:req|request)(?:\.clone\(\))?\.json\(\)(?:\s*\.catch\([^;\n]*?\)\s*)?\s*\)?`
const NOT_FIELDS = new Set(['toString', 'hasOwnProperty', 'length', 'map', 'forEach', 'filter'])

/** Text between the bracket at `open` and its match, without the brackets. */
function inside(source: string, open: number): string {
  const pairs: Record<string, string> = { '{': '}', '(': ')', '[': ']' }
  const closer = pairs[source[open]]
  let depth = 0
  for (let i = open; i < source.length; i++) {
    if (source[i] === source[open]) depth++
    else if (source[i] === closer && --depth === 0) return source.slice(open + 1, i)
  }
  return ''
}

/** The rest of the block that `from` is in. */
function restOfBlock(source: string, from: number): string {
  let depth = 0
  for (let i = from; i < source.length; i++) {
    if (source[i] === '{') depth++
    else if (source[i] === '}' && --depth < 0) return source.slice(from, i)
  }
  return source.slice(from)
}

/** Split on separators that are not inside brackets or quotes. */
function splitTop(text: string, separators: string): string[] {
  const parts: string[] = []
  let depth = 0
  let quote = ''
  let current = ''
  for (const char of text) {
    if (quote) {
      if (char === quote) quote = ''
    } else if (/["'`]/.test(char)) quote = char
    else if ('{[(<'.includes(char)) depth++
    else if ('}])>'.includes(char)) depth--
    else if (depth === 0 && separators.includes(char)) {
      parts.push(current)
      current = ''
      continue
    }
    current += char
  }
  return [...parts, current].map((p) => p.trim()).filter(Boolean)
}

function typeOfValue(value: string): string {
  if (/^-?\d/.test(value)) return 'number'
  if (/^(true|false)\b/.test(value)) return 'boolean'
  if (value.startsWith('[')) return 'array'
  if (value.startsWith('{')) return 'object'
  return 'string'
}

function typeOfAnnotation(type: string): string {
  if (/\[\]$|^(Readonly)?Array</.test(type)) return 'array'
  if (/^(string|number|boolean)\b/.test(type)) return type.match(/^\w+/)?.[0] ?? 'string'
  return /^['"]/.test(type) ? 'string' : 'object'
}

export function inferFunctionNotes(source: string): string {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')
  const inputs = new Map<string, Input>()
  const add = (name: string, found: Partial<Input>) => {
    if (!/^[\w$]+$/.test(name) || NOT_FIELDS.has(name)) return
    const known = inputs.get(name)
    inputs.set(name, {
      type: known?.type ?? found.type ?? 'string',
      required: known?.required ?? found.required ?? true,
      values: [...new Set([...(known?.values ?? []), ...(found.values ?? [])])],
    })
  }

  const addType = (type: string | undefined) => {
    if (!type) return
    let body = type.trim()
    if (/^\w+$/.test(body)) {
      const declared = new RegExp(`(?:interface\\s+${body}\\b[^{]*|type\\s+${body}\\s*=\\s*)\\{`)
      const match = declared.exec(code)
      if (!match) return
      body = inside(code, match.index + match[0].length - 1)
    } else if (body.startsWith('{')) body = inside(body, 0)
    else return
    for (const field of splitTop(body, ';,\n')) {
      const match = /^(?:readonly\s+)?["']?([\w$]+)["']?(\?)?\s*:\s*([\s\S]+)$/.exec(field)
      if (match) add(match[1], { type: typeOfAnnotation(match[3]), required: !match[2] })
    }
  }

  const addPattern = (pattern: string) => {
    for (const field of splitTop(pattern, ',')) {
      if (field.startsWith('...')) continue
      const [target, fallback] = splitTop(field, '=')
      const name = target.split(':')[0].trim()
      add(name, fallback ? { type: typeOfValue(fallback), required: false } : {})
    }
  }

  /** Every field of `variable` used in `scope`, then in the functions it is passed to. */
  const seen = new Set<string>()
  const follow = (variable: string, scope: string) => {
    const v = variable.replace(/\$/g, '\\$&')
    const use = new RegExp(
      `(?<![\\w$.])${v}\\??\\.([\\w$]+)(\\s*(?:\\?\\.|\\.)\\s*\\w+)?(?:\\s*===?\\s*['"]([^'"]+)['"])?`,
      'g'
    )
    for (const [, name, nested, value] of scope.matchAll(use)) {
      const method = nested && /\.\s*(length|map|filter|trim|toLowerCase|split|join)$/.test(nested)
      add(name, { type: nested && !method ? 'object' : 'string', values: value ? [value] : [] })
    }
    for (const match of scope.matchAll(
      new RegExp(`\\}\\s*(?::[^=]+)?=\\s*${v}\\s*(?:;|\\n|$)`, 'g')
    )) {
      const open = scope.lastIndexOf('{', match.index)
      if (open >= 0) addPattern(inside(scope, open))
    }
    for (const [, fn] of scope.matchAll(new RegExp(`([\\w$]+)\\(\\s*${v}\\s*[,)]`, 'g'))) {
      if (seen.has(fn)) continue
      seen.add(fn)
      const definition = new RegExp(
        `(?:function\\s+${fn}\\s*|(?:const|let)\\s+${fn}\\s*=\\s*(?:async\\s*)?)\\(`
      ).exec(code)
      if (!definition) continue
      const open = definition.index + definition[0].length - 1
      const args = inside(code, open)
      const bodyStart = code.indexOf('{', open + args.length + 2)
      if (bodyStart < 0) continue
      const [first = ''] = splitTop(args, ',')
      if (first.startsWith('{')) addPattern(inside(first, 0))
      else follow(first.split(/[:=?]/)[0].trim(), inside(code, bodyStart))
    }
  }

  const reads = new RegExp(`=\\s*${BODY}(?:\\s*as\\s+(\\w+|\\{[^}]*\\}))?`, 'g')
  for (const match of code.matchAll(reads)) {
    const left = code.slice(0, match.index).trimEnd()
    const declared = Math.max(left.lastIndexOf('const '), left.lastIndexOf('let '))
    const target = left.slice(declared < 0 ? left.lastIndexOf('\n') + 1 : declared)
    const text = target.replace(/^(const|let)\s+/, '').trim()
    if (text.startsWith('{')) {
      const pattern = inside(text, 0)
      addType(text.slice(pattern.length + 2).replace(/^\s*:/, ''))
      addType(match[1])
      addPattern(pattern)
    } else {
      const [name, ...type] = text.split(':')
      addType(type.join(':'))
      addType(match[1])
      follow(name.trim(), restOfBlock(code, match.index))
    }
  }

  for (const [, name] of code.matchAll(/searchParams\.get\(\s*['"`]([\w$-]+)['"`]\s*\)/g)) {
    add(name, { type: 'string', required: false })
  }

  return [...inputs]
    .map(([name, { type, required, values }]) => {
      const note = values.length > 0 ? `One of: ${values.join(', ')}` : 'Read from code'
      return `@param ${name} ${type} ${required ? 'required' : 'optional'} - ${note}`
    })
    .join('\n')
}
