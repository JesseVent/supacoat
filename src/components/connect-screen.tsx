'use client'

import { Loader2, ShieldAlert } from 'lucide-react'
import { type ComponentProps, type ReactNode, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Alert, AlertDescription } from '@/components/ui/alert'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { OAuthProject } from '@/lib/supabase-oauth'

export interface ManualCredentials {
  name: string
  url: string
  anonKey: string
  serviceRoleKey: string
  accessToken: string
}

const EMPTY: ManualCredentials = {
  name: '',
  url: '',
  anonKey: '',
  serviceRoleKey: '',
  accessToken: '',
}

interface ConnectScreenProps {
  backLabel: string
  onBack: () => void
  onDemo: () => void
  onOAuth: () => void
  /** Returns an error to show, or null once the connection is saved. */
  onSubmit: (credentials: ManualCredentials) => string | null
  isConnecting: boolean
  error: string | null
  /** Set after sign-in when the account has more than one project. */
  projects: OAuthProject[] | null
  onPickProject: (project: OAuthProject) => void
  onCancelProjects: () => void
}

export function ConnectScreen(props: ConnectScreenProps) {
  return (
    <div className="flex min-h-0 flex-1 flex-wrap overflow-y-auto">
      <section className="flex min-w-0 flex-[1_1_min(420px,100%)] flex-col gap-8 bg-poster px-6 pt-8 pb-12 text-poster-fg sm:px-12 sm:pt-10">
        <button
          type="button"
          onClick={props.onBack}
          className="min-h-11 self-start text-[15px] font-semibold hover:underline focus-visible:outline-white"
        >
          {props.backLabel}
        </button>
        <h1 className="display-1 mt-auto text-[clamp(56px,7vw,96px)]">Connect your project</h1>
        <ul className="flex max-w-[460px] flex-col gap-3 border-t-[1.5px] border-white/40 pt-5 text-[16.5px] leading-normal">
          <li>Keys stay in this browser tab and clear when you close it.</li>
          <li>Requests pass through this app&apos;s API routes, which do not store your keys.</li>
          <li>There is no server-side database.</li>
        </ul>
      </section>
      <section className="flex min-w-0 flex-[1_1_min(460px,100%)] items-center justify-center px-6 py-12 sm:px-12">
        <div className="flex w-full max-w-[460px] flex-col gap-[22px]">
          {props.error && (
            <Alert variant="destructive">
              <AlertDescription>{props.error}</AlertDescription>
            </Alert>
          )}
          {props.projects ? (
            <ProjectPicker {...props} projects={props.projects} />
          ) : (
            <Form {...props} />
          )}
        </div>
      </section>
    </div>
  )
}

function ProjectPicker({
  projects,
  isConnecting,
  onPickProject,
  onCancelProjects,
}: ConnectScreenProps & { projects: OAuthProject[] }) {
  return (
    <>
      <h2 className="section-title">Pick a project</h2>
      <ul className="flex flex-col gap-2">
        {projects.map((p) => (
          <li key={p.ref}>
            <button
              type="button"
              disabled={isConnecting}
              onClick={() => onPickProject(p)}
              className="flex min-h-14 w-full flex-col justify-center rounded-lg bg-soft px-4 py-2.5 text-left hover:bg-soft-hover disabled:opacity-50"
            >
              <b className="text-[15px] font-semibold">{p.name}</b>
              <span className="font-mono text-xs text-muted-foreground">
                {p.ref}, {p.region}
              </span>
            </button>
          </li>
        ))}
      </ul>
      <Button variant="soft" size="touch" className="self-start" onClick={onCancelProjects}>
        Back
      </Button>
    </>
  )
}

function Form({ onDemo, onOAuth, onSubmit, isConnecting }: ConnectScreenProps) {
  const [values, setValues] = useState(EMPTY)
  const [formError, setFormError] = useState<string | null>(null)
  const [isPrefilling, setIsPrefilling] = useState(false)
  const [secretAccepted, setSecretAccepted] = useState(false)
  const [warningOpen, setWarningOpen] = useState(false)
  const secretRef = useRef<HTMLInputElement>(null)

  // Focus once the accepted state has unlocked the field and the dialog has let go of focus.
  useEffect(() => {
    if (!secretAccepted) return
    const timer = setTimeout(() => secretRef.current?.focus(), 50)
    return () => clearTimeout(timer)
  }, [secretAccepted])

  const field = (key: keyof ManualCredentials) => ({
    id: `connect-${key}`,
    value: values[key],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
      setValues((prev) => ({ ...prev, [key]: e.target.value })),
  })

  const prefillFromEnv = async () => {
    setIsPrefilling(true)
    try {
      const data = await (await fetch('/api/seed-connection')).json()
      if (!data.available) {
        toast.info('No SEED_* variables found in .env')
        return
      }
      setValues({
        name: data.name || '',
        url: data.url || '',
        anonKey: data.anonKey || '',
        serviceRoleKey: data.serviceRoleKey || '',
        accessToken: data.accessToken || '',
      })
    } catch {
      toast.error('Failed to load .env values')
    } finally {
      setIsPrefilling(false)
    }
  }

  return (
    <form
      className="flex flex-col gap-[22px]"
      onSubmit={(e) => {
        e.preventDefault()
        setFormError(onSubmit(values))
      }}
    >
      <Button
        size="touch"
        className="h-14 bg-foreground text-base font-semibold text-background hover:bg-muted-foreground"
        onClick={onOAuth}
        disabled={isConnecting}
        type="button"
      >
        {isConnecting && <Loader2 className="animate-spin" />}
        {isConnecting ? 'Connecting…' : 'Connect with Supabase'}
      </Button>
      <p className="-mt-2 text-[14.5px] text-muted-foreground">
        Sign in with OAuth and pick a project. Nothing to paste.
      </p>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-rule pt-[22px]">
        <h2 className="section-title">Or enter keys yourself</h2>
        <Button
          type="button"
          variant="link"
          size="sm"
          onClick={prefillFromEnv}
          disabled={isPrefilling}
        >
          Prefill from .env
        </Button>
      </div>
      {formError && (
        <Alert variant="destructive">
          <AlertDescription>{formError}</AlertDescription>
        </Alert>
      )}
      <Field label="Connection name" placeholder="My Project" required {...field('name')} />
      <Field
        label="Supabase URL"
        type="url"
        placeholder="https://yourproject.supabase.co"
        required
        {...field('url')}
      />
      <Field
        label="Publishable key"
        type="password"
        placeholder="sb_publishable_..."
        required
        {...field('anonKey')}
      />
      <Field
        label="Secret key"
        badge="Local only"
        hint="It bypasses every RLS policy. Only use it when you run Supacoat locally."
        type="password"
        placeholder="Leave empty on the hosted site"
        ref={secretRef}
        onFocus={() => {
          if (secretAccepted) return
          secretRef.current?.blur()
          setWarningOpen(true)
        }}
        {...field('serviceRoleKey')}
      />
      <div className="flex flex-wrap gap-3">
        <Button type="submit" variant="coat" size="touch" className="h-12 px-7">
          Connect
        </Button>
        <Button type="button" variant="soft" size="touch" className="h-12" onClick={onDemo}>
          Try the demo instead
        </Button>
      </div>

      <AlertDialog open={warningOpen} onOpenChange={setWarningOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <ShieldAlert className="size-5 text-warn-strong" />
              Secret keys bypass row level security
            </AlertDialogTitle>
            <AlertDialogDescription className="space-y-2 text-sm">
              <span className="block">
                This key ignores every policy and gives unrestricted access to your database.
              </span>
              <span className="block">
                Only enter it when you run Supacoat on your own machine. On the hosted version at
                supabasehire.me, use a publishable key or OAuth instead.
              </span>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => setSecretAccepted(true)}>
              I understand, continue
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </form>
  )
}

function Field({
  label,
  badge,
  hint,
  id,
  ...input
}: ComponentProps<'input'> & { label: string; badge?: string; hint?: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="flex items-center gap-2 text-[14.5px] font-semibold">
        {label}
        {badge && (
          <span className="rounded-[4px] bg-warn-soft px-2 py-[3px] text-xs font-semibold text-warn-strong">
            {badge}
          </span>
        )}
      </label>
      <Input
        id={id}
        autoComplete="off"
        aria-describedby={hint ? `${id}-hint` : undefined}
        className="h-12 px-3.5 font-mono text-sm md:text-sm"
        {...input}
      />
      {hint && (
        <span id={`${id}-hint`} className="text-[13.75px] text-muted-foreground">
          {hint}
        </span>
      )}
    </div>
  )
}
