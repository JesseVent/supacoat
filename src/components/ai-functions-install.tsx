'use client'

import { Loader2, Sparkles } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { DeployResult } from '@/lib/ai-functions-deploy'
import { apiFetch } from '@/lib/api-auth'
import type { SupabaseConnection } from '@/lib/supabase-types'

const SQL_FILE = '/sql/supa_aisql--1.0.1.sql'

export function AiFunctionsInstall({
  connection,
  onInstalled,
}: {
  connection: SupabaseConnection
  onInstalled: () => void
}) {
  const [open, setOpen] = useState(false)
  const [isWorking, setIsWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [needs, setNeeds] = useState<'token' | 'replace' | null>(null)
  const [token, setToken] = useState('')
  const [isSqlDone, setIsSqlDone] = useState(false)

  const close = (next: boolean) => {
    if (isWorking) return
    setOpen(next)
    setToken('')
    setError(null)
    setNeeds(null)
  }

  const deploy = async (): Promise<DeployResult & { error?: string }> => {
    const res = await apiFetch('/api/ai-functions/deploy', connection, {
      replace: needs === 'replace',
      token: token.trim() || undefined,
    })
    return res.json()
  }

  const install = async () => {
    setIsWorking(true)
    setError(null)
    try {
      if (!isSqlDone) {
        const file = await fetch(SQL_FILE)
        if (!file.ok) throw new Error('Could not load the install SQL.')
        const query = await file.text()
        const result = await (await apiFetch('/api/sql', connection, { query })).json()
        if (result.error) throw new Error(result.error)
        setIsSqlDone(true)
      }
      const result = await deploy()
      if (result.error) throw new Error(result.error)
      if (result.status === 'needs_token') {
        setNeeds('token')
        if (token) setError('Supabase refused that token for this project.')
        return
      }
      if (result.status === 'needs_replace') {
        setNeeds('replace')
        return
      }
      toast.success('AI functions installed', {
        description: result.hasProviderKey
          ? 'Try one from AI demos.'
          : 'Now add OPENAI_API_KEY under Edge Functions, Secrets in the Supabase dashboard.',
        duration: result.hasProviderKey ? 4000 : 12000,
      })
      setOpen(false)
      setToken('')
      setNeeds(null)
      onInstalled()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setIsWorking(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" className="gap-1.5 self-start text-xs">
          <Sparkles className="size-3" />
          Install AI functions
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Install AI SQL functions</DialogTitle>
          <DialogDescription>
            Adds functions such as ai_complete() and ai_sentiment() to {connection.name}.
          </DialogDescription>
        </DialogHeader>

        <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
          <li>The http extension, if it is missing</li>
          <li>
            An <code>ai</code> schema and the public <code>ai_*</code> functions
          </li>
          <li>
            An edge function called <code>ai</code> and a secret called <code>AI_SQL_SECRET</code>
          </li>
        </ul>
        <p className="text-sm text-muted-foreground">
          Each call uses your own OPENAI_API_KEY and is billed by that provider.{' '}
          <a href={SQL_FILE} target="_blank" rel="noreferrer" className="text-link underline">
            View the SQL
          </a>
        </p>

        {needs === 'token' && (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="ai-deploy-token">Supabase access token</Label>
            <Input
              id="ai-deploy-token"
              type="password"
              autoComplete="off"
              placeholder="sbp_..."
              value={token}
              onChange={(e) => setToken(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              The SQL is installed, but this sign-in may not deploy functions. Create a token at{' '}
              <a
                href="https://supabase.com/dashboard/account/tokens"
                target="_blank"
                rel="noreferrer"
                className="text-link underline"
              >
                Account, Access Tokens
              </a>
              . It is used once and not saved.
            </p>
          </div>
        )}
        {needs === 'replace' && (
          <Alert variant="destructive">
            <AlertDescription>
              This project already has an edge function called ai. Continuing replaces its code.
            </AlertDescription>
          </Alert>
        )}
        {error && (
          <Alert variant="destructive">
            <AlertDescription className="break-words">{error}</AlertDescription>
          </Alert>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => close(false)} disabled={isWorking}>
            Cancel
          </Button>
          <Button
            variant={needs === 'replace' ? 'destructive' : 'default'}
            onClick={install}
            disabled={isWorking || (needs === 'token' && !token.trim())}
          >
            {isWorking && <Loader2 className="size-3.5 animate-spin" />}
            {needs === 'replace' ? 'Replace and install' : needs === 'token' ? 'Deploy' : 'Install'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
