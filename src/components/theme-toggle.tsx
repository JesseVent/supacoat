'use client'

import { Moon, Sun } from 'lucide-react'
import { useTheme } from 'next-themes'
import { useSyncExternalStore } from 'react'
import { Button } from '@/components/ui/button'

const emptySubscribe = () => () => {}

export function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme()

  // The server cannot know the stored theme, so render the default (dark) until mounted.
  const mounted = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  )
  const isDark = !mounted || resolvedTheme !== 'light'

  return (
    <Button
      variant="soft"
      size="touch-icon"
      onClick={() => setTheme(isDark ? 'light' : 'dark')}
      aria-label={isDark ? 'Switch to light' : 'Switch to dark'}
    >
      {isDark ? <Sun /> : <Moon />}
    </Button>
  )
}
