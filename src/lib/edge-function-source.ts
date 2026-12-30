import { brotliDecompressSync } from 'node:zlib'

interface SourceFile {
  name: string
  content: string
}

/** One file as it is; several under a heading each, entry point first. */
function joinFiles(files: SourceFile[], entry?: string): string | null {
  if (files.length === 0) return null
  if (files.length === 1) return files[0].content
  const rank = (f: SourceFile) =>
    (entry ? entry.endsWith(f.name) : /(^|\/)index\.[jt]sx?$/.test(f.name)) ? 0 : 1
  return [...files]
    .sort((a, b) => rank(a) - rank(b))
    .map((f) => `// ${f.name}\n${f.content}`)
    .join('\n\n')
}

/** Source code from the `get_edge_function` tool, or null when it returned none. */
export function sourceFromToolResult(raw: string): string | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return raw.trim() || null
  }
  if (typeof parsed === 'string') return parsed || null
  if (!parsed || typeof parsed !== 'object') return null
  const result = parsed as Record<string, unknown>
  for (const key of ['source_code', 'code', 'content']) {
    const value = result[key]
    if (typeof value === 'string' && value) return value
  }
  const files = Array.isArray(result.files) ? (result.files as Partial<SourceFile>[]) : []
  return joinFiles(
    files.filter(
      (f): f is SourceFile => typeof f.name === 'string' && typeof f.content === 'string'
    ),
    typeof result.entrypoint_path === 'string' ? result.entrypoint_path : undefined
  )
}

const MAP_START = '{"version":3'

/** The JSON object starting at `start`, or null if it does not close. */
function jsonAt(text: string, start: number): string | null {
  let depth = 0
  let quoted = false
  for (let i = start; i < text.length; i++) {
    const char = text[i]
    if (quoted) {
      if (char === '\\') i++
      else if (char === '"') quoted = false
    } else if (char === '"') quoted = true
    else if (char === '{') depth++
    else if (char === '}' && --depth === 0) return text.slice(start, i + 1)
  }
  return null
}

/**
 * A deployed function is a compiled bundle (eszip), but its source maps keep the original
 * files. Reading only those works across bundle versions and needs no parser dependency.
 */
export function sourceFromBundle(bundle: Uint8Array): string | null {
  let bytes = Buffer.from(bundle)
  if (bytes.subarray(0, 4).toString('latin1') === 'EZBR') {
    try {
      bytes = brotliDecompressSync(bytes.subarray(4))
    } catch {
      return null
    }
  }
  const text = bytes.toString('utf8')
  const files = new Map<string, string>()
  for (let at = text.indexOf(MAP_START); at >= 0; at = text.indexOf(MAP_START, at + 1)) {
    try {
      const map = JSON.parse(jsonAt(text, at) ?? '') as {
        sources: string[]
        sourcesContent?: (string | null)[]
      }
      map.sources.forEach((name, i) => {
        const content = map.sourcesContent?.[i]
        const isLibrary = /^(https?|npm|jsr|node):/.test(name) || name.includes('node_modules/')
        if (content && !isLibrary) files.set(name, content)
      })
    } catch {
      // not a source map after all; keep looking
    }
  }
  return joinFiles([...files].map(([name, content]) => ({ name, content })))
}
