import { type NextRequest, NextResponse } from 'next/server'
import { forwardableTraceHeaders, getConnectionFromHeaders } from '@/lib/api-auth'
import { resolveProjectKey } from '@/lib/project-secret-key'

const DEMO_CONNECTION_ID = '__demo__'

// POST /api/storage/download — proxy-fetch a private storage file using service role key
// body: { connection, bucket, path }
export async function POST(request: NextRequest) {
  try {
    const body = await request.json()
    const { bucket, path } = body as {
      bucket: string
      path: string
    }
    const connection = getConnectionFromHeaders(request)

    if (!connection || !bucket || !path) {
      return NextResponse.json(
        { error: 'connection, bucket, and path are required' },
        { status: 400 }
      )
    }

    // Demo mode — redirect to the static public asset (works across all environments)
    if (connection.id === DEMO_CONNECTION_ID) {
      return NextResponse.redirect(new URL('/sample-analytics.parquet', request.url), 302)
    }

    const { key, isSecret } = await resolveProjectKey(connection)
    if (!key) {
      return NextResponse.json(
        {
          error: 'This project has no API key saved. Add one in Settings.',
          code: 'needs_secret_key',
        },
        { status: 400 }
      )
    }

    const objectPath = [bucket, ...path.split('/')].map(encodeURIComponent).join('/')
    const url = `${connection.supabaseUrl.replace(/\/$/, '')}/storage/v1/object/${objectPath}`
    const res = await fetch(url, {
      headers: {
        Authorization: `Bearer ${key}`,
        apikey: key,
        ...forwardableTraceHeaders(request),
      },
    })

    if (!res.ok) {
      const text = await res.text()
      // Storage says "not found" for a private file the key may not read.
      if (!isSecret && [400, 401, 403, 404].includes(res.status)) {
        return NextResponse.json(
          {
            error:
              'This file is private and the publishable key cannot read it. Add the project secret key in Settings to preview it.',
            code: 'needs_secret_key',
          },
          { status: 403 }
        )
      }
      return NextResponse.json(
        { error: `Storage error (${res.status}): ${text}` },
        { status: res.status >= 400 ? res.status : 502 }
      )
    }

    const buffer = await res.arrayBuffer()
    return new NextResponse(buffer, {
      status: 200,
      headers: {
        'Content-Type': res.headers.get('content-type') || 'application/octet-stream',
        'Content-Length': buffer.byteLength.toString(),
        'Cache-Control': 'private, max-age=300',
      },
    })
  } catch (error) {
    const cause = error instanceof Error && error.cause instanceof Error ? error.cause.message : ''
    const message = error instanceof Error ? error.message : String(error)
    return NextResponse.json(
      { error: `Could not download the file: ${cause ? `${message} (${cause})` : message}` },
      { status: 500 }
    )
  }
}
