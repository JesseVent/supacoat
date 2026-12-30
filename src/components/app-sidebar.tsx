'use client'

import {
  Activity,
  BookOpen,
  DatabaseBackup,
  GitFork,
  HardDrive,
  Layers,
  LayoutDashboard,
  ScrollText,
  Settings,
  Shield,
  ShieldAlert,
  Terminal,
  Zap,
} from 'lucide-react'
import { AppLogo } from '@/components/app-logo'
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from '@/components/ui/sidebar'
import type { ActivePanel } from '@/lib/supabase-types'

type NavItem = { value: ActivePanel; icon: typeof LayoutDashboard; label: string; title: string }

// Grouped nav for the left sidebar. 13 panels no longer fit a single
// horizontal tab row, so they're bucketed by what you're doing with them.
const NAV_GROUPS: { label: string; items: NavItem[] }[] = [
  {
    label: 'Inspect',
    items: [
      { value: 'dashboard', icon: LayoutDashboard, label: 'Dashboard', title: 'Dashboard' },
      { value: 'schema', icon: GitFork, label: 'Schema', title: 'Schema' },
      { value: 'rls', icon: Shield, label: 'RLS', title: 'Row Level Security' },
      { value: 'storage', icon: HardDrive, label: 'Storage', title: 'Storage' },
      { value: 'catalog', icon: BookOpen, label: 'Catalog', title: 'Data Catalog' },
    ],
  },
  {
    label: 'Run',
    items: [
      { value: 'sql', icon: Terminal, label: 'SQL', title: 'SQL Editor' },
      { value: 'edge-functions', icon: Zap, label: 'Functions', title: 'Edge Functions' },
    ],
  },
  {
    label: 'Observe',
    items: [
      { value: 'logs', icon: ScrollText, label: 'Logs', title: 'Database Logs' },
      { value: 'traces', icon: Activity, label: 'Traces', title: 'Traces' },
      {
        value: 'resource-warnings',
        icon: ShieldAlert,
        label: 'Warnings',
        title: 'Resource Warnings',
      },
    ],
  },
  {
    label: 'Manage',
    items: [
      { value: 'backup', icon: DatabaseBackup, label: 'Backup', title: 'Project Backup' },
      { value: 'iceberg', icon: Layers, label: 'Iceberg', title: 'Analytics' },
      { value: 'settings', icon: Settings, label: 'Settings', title: 'Settings' },
    ],
  },
]

export function AppSidebar({
  activePanel,
  onSelect,
}: {
  activePanel: ActivePanel
  onSelect: (panel: ActivePanel) => void
}) {
  const { isMobile, setOpenMobile } = useSidebar()

  const select = (panel: ActivePanel) => {
    onSelect(panel)
    // On mobile the rail is a drawer over the content — close it once a panel is chosen.
    if (isMobile) setOpenMobile(false)
  }

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader className="px-3 pt-4 pb-3 group-data-[collapsible=icon]:px-2">
        <div className="flex h-11 items-center gap-2.5 overflow-hidden px-2 text-sidebar-accent-foreground group-data-[collapsible=icon]:px-0">
          <AppLogo className="size-[30px] shrink-0" />
          <span className="font-display truncate text-[18px] leading-none font-bold font-stretch-[90%] group-data-[collapsible=icon]:hidden">
            Supacoat
          </span>
        </div>
      </SidebarHeader>

      <SidebarContent className="gap-0.5 px-1">
        {NAV_GROUPS.map((group) => (
          <SidebarGroup key={group.label}>
            <SidebarGroupLabel className="h-6 px-2.5 text-xs text-sidebar-foreground">
              {group.label}
            </SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu className="gap-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon
                  return (
                    <SidebarMenuItem key={item.value}>
                      <SidebarMenuButton
                        isActive={activePanel === item.value}
                        tooltip={item.title}
                        onClick={() => select(item.value)}
                        aria-current={activePanel === item.value ? 'page' : undefined}
                        className="h-9 [@media(max-height:740px)]:h-7 gap-2.5 rounded-lg px-2.5 text-[13.75px] font-medium data-[active=true]:bg-nav-active data-[active=true]:text-nav-active-fg"
                      >
                        <Icon />
                        <span>{item.label}</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  )
                })}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}
      </SidebarContent>
    </Sidebar>
  )
}
