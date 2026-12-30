import { type NextRequest, NextResponse } from 'next/server'
import { getConnectionFromHeaders } from '@/lib/api-auth'
import { sourceFromBundle, sourceFromToolResult } from '@/lib/edge-function-source'
import { mcpClientFromRequest } from '@/lib/mcp-server-client'
import { projectRefFromUrl } from '@/lib/supabase-mcp-client'
import type { SupabaseConnection } from '@/lib/supabase-types'

async function sourceFromDeployment(
  connection: SupabaseConnection,
  slug: string
): Promise<string | null> {
  const ref = projectRefFromUrl(connection.supabaseUrl)
  if (!ref || !connection.accessToken) return null
  const res = await fetch(
    `https://api.supabase.com/v1/projects/${encodeURIComponent(ref)}/functions/${encodeURIComponent(slug)}/body`,
    { headers: { Authorization: `Bearer ${connection.accessToken}` } }
  ).catch(() => null)
  return res?.ok ? sourceFromBundle(new Uint8Array(await res.arrayBuffer())) : null
}

// POST /api/edge-functions/code — retrieve edge function source code via MCP
// body: { functionSlug: string }
export async function POST(request: NextRequest) {
  try {
    const body = await request.json()
    const { functionSlug } = body as { functionSlug?: string }
    const connection = getConnectionFromHeaders(request)

    if (!connection || !functionSlug) {
      return NextResponse.json(
        { error: 'connection and functionSlug are required' },
        { status: 400 }
      )
    }

    const client = mcpClientFromRequest(request)
    if (!client) {
      return NextResponse.json(
        { error: 'OAuth access token required to fetch edge function code.' },
        { status: 403 }
      )
    }

    let toolError: Error | null = null
    let code = await client
      .callTool('get_edge_function', { function_slug: functionSlug })
      .then(sourceFromToolResult)
      .catch((err: Error) => {
        toolError = err
        return null
      })
      .finally(() => client.disconnect())

    // Older deployments lack the metadata the tool needs, but the bundle holds the source.
    code ??= await sourceFromDeployment(connection, functionSlug)

    if (!code) {
      if (toolError) throw toolError
      return NextResponse.json(
        { error: 'Supabase returned no source for this function.' },
        { status: 404 }
      )
    }

    return NextResponse.json({ code })
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    if (/unauthorized|jwt|token.*(expired|invalid)/i.test(msg)) {
      return NextResponse.json({ error: msg }, { status: 401 })
    }
    return NextResponse.json({
      error: /missing metadata/i.test(msg)
        ? 'Supabase cannot return the source of this function because of how it was deployed, and this sign-in may not download its bundle. Deploying the function again fixes this.'
        : `Could not load the function source: ${msg}`,
    })
  }
}
