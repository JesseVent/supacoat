import type { SQLQueryResult } from '@/lib/supabase-types'

/**
 * MCP wraps a Postgres failure in `{"error":{"name":...,"message":"Failed to run
 * sql query: ERROR: ..."}}`. Unwrap it so the UI shows the Postgres error, not JSON.
 */
export function unwrapMcpError(text: string): string {
  try {
    const message = (JSON.parse(text) as { error?: { message?: unknown } })?.error?.message
    if (typeof message === 'string' && message.trim()) {
      return message.replace(/^Failed to run sql query:\s*/i, '').trim()
    }
  } catch {
    // not JSON — already readable
  }
  return text
}

export function isMissingAiFunction(result: SQLQueryResult): boolean {
  return !result.success && /function\s+(public\.)?ai_\w+.*does not exist/i.test(result.error ?? '')
}

/**
 * The `ai_*` functions ship in the supa_aisql extension, not in stock Postgres, so a
 * project without it fails every AI demo with a bare 42883. Say how to install it.
 */
export function withAiInstallHint(result: SQLQueryResult): SQLQueryResult {
  if (!isMissingAiFunction(result)) return result
  return {
    ...result,
    error: `${result.error}\n\nThe ai_* functions come from the supa_aisql extension, which is not installed on this project. Use "Install AI functions", or if the project has database.dev run:\n\n  select dbdev.install('JesseVent/supa_aisql');\n  create extension "JesseVent/supa_aisql";`,
  }
}

/** Postgres errors carry LINE/HINT detail — a toast only has room for the headline. */
export function firstLine(error: string | undefined): string {
  return error?.split('\n')[0]?.trim() || 'Unknown error'
}
