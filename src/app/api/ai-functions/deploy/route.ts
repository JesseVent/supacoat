import { type NextRequest, NextResponse } from 'next/server'
import { deployAiFunction } from '@/lib/ai-functions-deploy'
import { getConnectionFromHeaders } from '@/lib/api-auth'
import { parseMcpSqlRows } from '@/lib/mcp-response-parser'
import { mcpClientFromRequest } from '@/lib/mcp-server-client'
import { projectRefFromUrl } from '@/lib/supabase-mcp-client'

// POST /api/ai-functions/deploy: deploy the edge function behind the ai_* SQL functions
// body: { replace?: boolean, token?: string }. `token` is an sbp_ token for when the sign-in
// may not deploy; it is used for this request only.
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => ({}))) as { replace?: boolean; token?: string }
  const connection = getConnectionFromHeaders(request)
  const projectRef = connection && projectRefFromUrl(connection.supabaseUrl)
  const client = mcpClientFromRequest(request)
  if (!connection?.accessToken || !projectRef || !client) {
    return NextResponse.json({ error: 'Sign in with Supabase first.' }, { status: 403 })
  }

  const token = body.token || connection.accessToken
  try {
    const result = await deployAiFunction({
      projectRef,
      replace: body.replace === true,
      request: async (method, path, data) => {
        const res = await fetch(
          `https://api.supabase.com/v1/projects/${encodeURIComponent(projectRef)}${path}`,
          {
            method,
            headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: data === undefined ? undefined : JSON.stringify(data),
          }
        )
        return { status: res.status, text: await res.text() }
      },
      runSql: async (query) => parseMcpSqlRows(await client.callTool('execute_sql', { query })),
    })
    return NextResponse.json(result)
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : String(error) })
  } finally {
    client.disconnect().catch(() => {})
  }
}
