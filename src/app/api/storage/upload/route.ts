import { type NextRequest, NextResponse } from 'next/server'
import { forwardableTraceHeaders, getConnectionFromHeaders } from '@/lib/api-auth'
import { resolveProjectKey } from '@/lib/project-secret-key'

// POST /api/storage/upload — Upload a file to Supabase Storage
// Body: { bucket: string, fileName: string, mimeType: string, data: base64-string }
export async function POST(request: NextRequest) {
  try {
    const body = await request.json()
    const { bucket, fileName, mimeType, data } = body as {
      bucket: string
      fileName: string
      mimeType: string
      data: string
    }
    const connection = getConnectionFromHeaders(request)

    if (!connection || !bucket || !fileName || !data) {
      return NextResponse.json(
        { error: 'connection, bucket, fileName, and data are required' },
        { status: 400 }
      )
    }

    const { key } = await resolveProjectKey(connection)
    if (!key) {
      return NextResponse.json(
        { error: 'Service role key required to upload files' },
        { status: 400 }
      )
    }

    // Decode base64 and upload to Supabase Storage
    const buffer = Buffer.from(data, 'base64')
    const url = `${connection.supabaseUrl.replace(/\/$/, '')}/storage/v1/object/${[bucket, ...fileName.split('/')].map(encodeURIComponent).join('/')}`

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        apikey: key,
        'Content-Type': mimeType || 'application/octet-stream',
        'x-upsert': 'true',
        ...forwardableTraceHeaders(request),
      },
      body: buffer,
    })

    if (!res.ok) {
      const text = await res.text()
      return NextResponse.json(
        { error: `Storage upload error (${res.status}): ${text}` },
        { status: res.status >= 400 ? res.status : 502 }
      )
    }

    return NextResponse.json({ success: true, path: `${bucket}/${fileName}` })
  } catch (error) {
    return NextResponse.json(
      { error: `Failed to upload file: ${error instanceof Error ? error.message : String(error)}` },
      { status: 500 }
    )
  }
}
