'use client'

import {
  Background,
  BackgroundVariant,
  Controls,
  type Edge,
  Handle,
  MarkerType,
  type Node,
  Panel,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useReactFlow,
} from '@xyflow/react'
import {
  type MouseEvent as ReactMouseEvent,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react'
import '@xyflow/react/dist/style.css'
import dagre from '@dagrejs/dagre'
import {
  forceCenter,
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
} from 'd3-force'
import { Button } from '@/components/ui/button'
import type { ColumnInfo, ForeignKeyInfo, TableRLSInfo, TableSchema } from '@/lib/supabase-types'
import { cn } from '@/lib/utils'

// ─── Props ───

export interface SchemaDiagramProps {
  tables: TableSchema[]
  rlsStatuses: TableRLSInfo[]
  selectedTable: string | null
  onSelectTable: (tableName: string | null) => void
}

// ─── Custom Node Data ───

interface TableNodeData extends Record<string, unknown> {
  tableName: string
  tableType?: 'BASE TABLE' | 'VIEW'
  securityInvoker?: boolean
  columns: ColumnInfo[]
  foreignKeys: ForeignKeyInfo[]
  rlsEnabled: boolean
  rlsUnknown?: boolean
  rlsPoliciesCount: number
  isSelected: boolean
  onSelectTable: (tableName: string | null) => void
}

// ─── Layout Constants ───

const ROW_HEIGHT = 20
const HEADER_HEIGHT = 36
const NODE_PADDING_Y = 8
const NODE_WIDTH = 220
const COLS_PER_ROW = 3
const H_GAP = 80
const V_GAP = 60

// ─── Helpers ───

function calculateNodeHeight(columnCount: number): number {
  return HEADER_HEIGHT + columnCount * ROW_HEIGHT + NODE_PADDING_Y * 2
}

function getRLSForTable(tableName: string, rlsStatuses: TableRLSInfo[]): TableRLSInfo | undefined {
  return rlsStatuses.find((r) => r.tableName === tableName)
}

// ─── Dagre Auto-Layout ───

function getForceLayoutedElements(nodes: Node[], edges: Edge[]): { nodes: Node[]; edges: Edge[] } {
  const width = (node: Node) => (node.style?.width as number) ?? NODE_WIDTH
  const height = (node: Node) => (node.style?.minHeight as number) ?? 200

  // Seed in a circle — avoids zero-distance singularity
  const spread = Math.sqrt(nodes.length) * 100
  const simNodes = nodes.map((n, i) => ({
    id: n.id,
    x: spread * Math.cos((2 * Math.PI * i) / nodes.length) + (Math.random() - 0.5) * 20,
    y: spread * Math.sin((2 * Math.PI * i) / nodes.length) + (Math.random() - 0.5) * 20,
    w: width(n),
    h: height(n),
  }))

  const idIndex = new Map(simNodes.map((n, i) => [n.id, i]))
  const simLinks = edges
    .map((e) => ({ source: e.source, target: e.target }))
    .filter((l) => idIndex.has(l.source) && idIndex.has(l.target))

  const connectedIds = new Set(simLinks.flatMap((l) => [l.source, l.target]))

  forceSimulation(simNodes)
    .force(
      'link',
      forceLink(simLinks)
        .id((d) => (d as (typeof simNodes)[0]).id)
        .distance(220)
        .strength(0.9)
    )
    // Fixed charge — avgSize-proportional was too aggressive for large tables
    .force('charge', forceManyBody().strength(-350).distanceMax(500))
    .force('center', forceCenter(0, 0).strength(0.25))
    .force(
      'collide',
      forceCollide<(typeof simNodes)[0]>()
        .radius((n) => Math.max(n.w, n.h) / 2 + 20)
        .strength(0.9)
    )
    // All nodes drift toward center; isolated ones pulled harder
    .force(
      'gx',
      forceX<(typeof simNodes)[0]>(0).strength((n) => (connectedIds.has(n.id) ? 0.04 : 0.2))
    )
    .force(
      'gy',
      forceY<(typeof simNodes)[0]>(0).strength((n) => (connectedIds.has(n.id) ? 0.04 : 0.2))
    )
    .alphaDecay(0.02)
    .stop()
    .tick(500)

  return {
    nodes: nodes.map((node, i) => ({
      ...node,
      position: {
        x: simNodes[i].x - width(node) / 2,
        y: simNodes[i].y - height(node) / 2,
      },
    })),
    edges,
  }
}

const RANK_GAP = 88
const NODE_GAP = 40

export function getLayoutedElements<N extends Node>(
  nodes: N[],
  edges: Edge[],
  direction: 'LR' | 'TB'
): { nodes: N[]; edges: Edge[] } {
  const isHorizontal = direction === 'LR'
  const heightOf = (node: Node) => (node.style?.minHeight as number) ?? 200

  const targets = new Map<string, Set<string>>()
  const referenced = new Set<string>()
  for (const edge of edges) {
    if (edge.source === edge.target) continue
    targets.set(edge.source, (targets.get(edge.source) ?? new Set()).add(edge.target))
    referenced.add(edge.target)
  }
  // A table that only points at one other can sit on its far side, so a hub such as users
  // gets neighbours on both sides instead of one tall column.
  const isMirrored = (id: string) =>
    isHorizontal && !referenced.has(id) && targets.get(id)?.size === 1

  const g = new dagre.graphlib.Graph()
  g.setDefaultEdgeLabel(() => ({}))
  g.setGraph({ rankdir: direction, ranksep: RANK_GAP, nodesep: NODE_GAP, edgesep: 24 })
  const linked = nodes.filter((n) => targets.has(n.id) || referenced.has(n.id))
  for (const node of linked) g.setNode(node.id, { width: NODE_WIDTH, height: heightOf(node) })
  for (const { source, target } of edges) {
    if (isMirrored(source)) g.setEdge(target, source)
    else g.setEdge(source, target)
  }
  dagre.layout(g)

  const positions = new Map<string, { x: number; y: number }>()
  const columnBottoms = new Map<number, number>()
  let right = 0
  let bottom = 0
  for (const node of linked) {
    const { x, y } = g.node(node.id)
    positions.set(node.id, { x: x - NODE_WIDTH / 2, y: y - heightOf(node) / 2 })
    right = Math.max(right, x + NODE_WIDTH / 2)
    bottom = Math.max(bottom, y + heightOf(node) / 2)
    const left = x - NODE_WIDTH / 2
    columnBottoms.set(left, Math.max(columnBottoms.get(left) ?? 0, y + heightOf(node) / 2))
  }

  // A line that skips a column crosses it at its source's height. Keep that space clear, or the
  // line looks like it belongs to the table placed over it.
  for (const { source, target } of edges) {
    const from = g.node(source)
    const to = g.node(target)
    if (!from || !to) continue
    for (const [left, lowest] of columnBottoms) {
      const center = left + NODE_WIDTH / 2
      if (center > Math.min(from.x, to.x) + 1 && center < Math.max(from.x, to.x) - 1)
        columnBottoms.set(left, Math.max(lowest, from.y))
    }
  }

  // Tables and views with no foreign keys go under the shortest column, which keeps the graph
  // narrow and readable. Those that do not fit fill columns on the right.
  const columnHeight = Math.max(bottom, 700)
  let x = linked.length > 0 ? right + RANK_GAP : 0
  let y = 0
  for (const node of nodes) {
    if (positions.has(node.id)) continue
    const [shortest] = isHorizontal ? [...columnBottoms].sort((a, b) => a[1] - b[1]) : []
    if (shortest && shortest[1] + NODE_GAP + heightOf(node) <= columnHeight) {
      const top = shortest[1] + NODE_GAP
      positions.set(node.id, { x: shortest[0], y: top })
      columnBottoms.set(shortest[0], top + heightOf(node))
      continue
    }
    if (y > 0 && y + heightOf(node) > columnHeight) {
      x += NODE_WIDTH + NODE_GAP
      y = 0
    }
    positions.set(node.id, { x, y })
    y += heightOf(node) + NODE_GAP
  }

  return {
    nodes: nodes.map((node) => ({
      ...node,
      position: positions.get(node.id) ?? { x: 0, y: 0 },
    })),
    edges: edges.map((edge) => {
      const mirrored = isMirrored(edge.source)
      const from = positions.get(edge.source)
      const to = positions.get(edge.target)
      const gap = from && to ? Math.abs(to.x - from.x) - NODE_WIDTH : 0
      return {
        ...edge,
        sourceHandle: mirrored ? 'source-left' : 'source-right',
        targetHandle: mirrored ? 'target-right' : 'target-left',
        // An edge that skips a column turns just before its target, not behind the column.
        pathOptions: {
          stepPosition: isHorizontal && gap > RANK_GAP * 1.5 ? 1 - RANK_GAP / 2 / gap : 0.5,
        },
      }
    }),
  }
}

// ─── Custom Table Node ───

/** Header colour and wording for a node. Green = coated, red = bare, amber = check it. */
function nodeStatus(data: TableNodeData): { header: string; label: string } {
  if (data.tableType === 'VIEW') {
    return data.securityInvoker === true
      ? { header: 'bg-quiet text-quiet-fg', label: 'View' }
      : { header: 'bg-amber text-on-coat', label: 'View' }
  }
  if (data.rlsUnknown) return { header: 'bg-amber text-on-coat', label: 'RLS unknown' }
  if (!data.rlsEnabled) return { header: 'bg-bad text-white', label: 'RLS off' }
  const n = data.rlsPoliciesCount
  if (n === 0) return { header: 'bg-amber text-on-coat', label: 'No policies' }
  return { header: 'bg-coat text-on-coat', label: `${n} ${n === 1 ? 'policy' : 'policies'}` }
}

function TableNode({ data }: { data: TableNodeData }) {
  const { tableName, columns, foreignKeys, isSelected, onSelectTable } = data
  const status = nodeStatus(data)
  const foreignKeyColumns = new Set(foreignKeys.map((fk) => fk.column_name))

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: ReactFlow custom nodes are interactive graph elements
    // biome-ignore lint/a11y/useKeyWithClickEvents: ReactFlow handles canvas-wide keyboard interactions
    <div
      className={cn(
        'relative cursor-pointer rounded-[12px] bg-well font-mono',
        isSelected && 'outline-3 outline-offset-1 outline-foreground'
      )}
      onClick={() => onSelectTable(tableName)}
    >
      {(['target', 'source'] as const).map((type) =>
        [Position.Left, Position.Right].map((side) => (
          <Handle
            key={`${type}-${side}`}
            id={`${type}-${side}`}
            type={type}
            position={side}
            isConnectable={false}
            className="!size-1 !min-w-0 !border-0 !bg-transparent"
          />
        ))
      )}
      <div
        className={cn(
          'flex h-9 items-center justify-between gap-2 rounded-t-[12px] px-3 text-xs',
          status.header
        )}
      >
        <b className="truncate font-semibold">{tableName}</b>
        <span className="shrink-0 font-sans text-[11.5px] font-semibold">{status.label}</span>
      </div>
      <div className="px-3 py-2">
        {columns.map((col) => (
          <div
            key={col.column_name}
            className="flex justify-between gap-2 text-[11px] leading-5"
            title={col.is_nullable === 'YES' ? `${col.column_name} is nullable` : undefined}
          >
            <span className={cn('truncate', foreignKeyColumns.has(col.column_name) && 'text-link')}>
              {col.column_name}
            </span>
            <span className="max-w-[60%] shrink-0 truncate text-muted-foreground">
              {col.data_type.replace('timestamp with time zone', 'timestamptz')}
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}

// ─── Build Nodes & Edges ───

function buildNodesAndEdges(
  tables: TableSchema[],
  rlsStatuses: TableRLSInfo[],
  onSelectTable: (tableName: string | null) => void
): { nodes: Node<TableNodeData>[]; edges: Edge[] } {
  const nodes: Node<TableNodeData>[] = []
  const edges: Edge[] = []

  // Build nodes with grid layout
  tables.forEach((table, index) => {
    const rls = getRLSForTable(table.tableName, rlsStatuses)
    const rlsEnabled = rls?.rlsEnabled ?? false
    const rlsUnknown = rls?.rlsUnknown ?? false
    const policiesCount = rls?.policies.length ?? 0

    const height = calculateNodeHeight(table.columns.length)

    const row = Math.floor(index / COLS_PER_ROW)
    const col = index % COLS_PER_ROW
    const x = col * (NODE_WIDTH + H_GAP) + col * 40
    const y = row * (300 + V_GAP)

    nodes.push({
      id: table.tableName,
      type: 'tableNode',
      position: { x, y },
      data: {
        tableName: table.tableName,
        tableType: table.tableType,
        securityInvoker: table.securityInvoker,
        columns: table.columns,
        foreignKeys: table.foreignKeys,
        rlsEnabled,
        rlsUnknown,
        rlsPoliciesCount: policiesCount,
        isSelected: false,
        onSelectTable,
      },
      style: { width: NODE_WIDTH, minHeight: height },
    })
  })

  // Build edges for foreign key relationships
  const tableNameSet = new Set(tables.map((t) => t.tableName))

  tables.forEach((table) => {
    const rls = getRLSForTable(table.tableName, rlsStatuses)
    const rlsEnabled = rls?.rlsEnabled ?? false
    const rlsUnknown = rls?.rlsUnknown ?? false
    const isBare = !rlsEnabled && !rlsUnknown
    const edgeColor = isBare ? 'var(--bad-text)' : 'var(--edge)'

    table.foreignKeys.forEach((fk, fkIndex) => {
      // Only draw edge if both tables exist in our diagram
      if (!tableNameSet.has(fk.foreign_table_name)) return

      const edgeId = `${table.tableName}-${fk.column_name}-${fk.foreign_table_name}-${fkIndex}`
      edges.push({
        id: edgeId,
        source: table.tableName,
        target: fk.foreign_table_name,
        type: 'smoothstep',
        animated: false,
        style: {
          stroke: edgeColor,
          strokeWidth: 2,
          strokeDasharray: isBare ? '6 5' : undefined,
        },
        markerEnd: {
          type: MarkerType.ArrowClosed,
          color: edgeColor,
          width: 16,
          height: 16,
        },
        ariaLabel: `${table.tableName}.${fk.column_name} to ${fk.foreign_table_name}.${fk.foreign_column_name}`,
      })
    })
  })

  return { nodes, edges }
}

// ─── Inner Diagram with ReactFlow hooks ───

function SchemaDiagramInner({
  tables,
  rlsStatuses,
  selectedTable,
  onSelectTable,
}: SchemaDiagramProps) {
  const { fitView } = useReactFlow()
  const [layoutMode, setLayoutMode] = useState<'TB' | 'LR' | 'Force'>('LR')
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null)
  const nodeTypes = useMemo(() => ({ tableNode: TableNode }), [])

  // biome-ignore lint/correctness/useExhaustiveDependencies: onSelectTable is deliberately excluded — selection is applied separately
  const { nodes: initialNodes, edges: initialEdges } = useMemo(
    () => buildNodesAndEdges(tables, rlsStatuses, onSelectTable),
    [tables, rlsStatuses]
  )

  const [nodes, setNodes, onNodesChange] = useNodesState(initialNodes)
  const [edges, setEdges, onEdgesChange] = useEdgesState(initialEdges)

  const applyLayout = useCallback((mode: 'TB' | 'LR' | 'Force', nds: Node[], edgs: Edge[]) => {
    if (mode === 'Force') {
      const forced = getForceLayoutedElements(nds, edgs)
      const { edges: plain } = getLayoutedElements(nds, edgs, 'TB')
      return { nodes: forced.nodes, edges: plain }
    }
    return getLayoutedElements(nds, edgs, mode)
  }, [])

  const handleAutoLayout = useCallback(() => {
    const next: 'TB' | 'LR' | 'Force' =
      layoutMode === 'TB' ? 'LR' : layoutMode === 'LR' ? 'Force' : 'TB'
    setLayoutMode(next)
    const layouted = applyLayout(next, nodes, edges)
    setNodes(layouted.nodes as typeof nodes)
    setEdges(layouted.edges)
    setTimeout(() => fitView({ padding: 0.06, duration: 500 }), 50)
  }, [layoutMode, nodes, edges, setNodes, setEdges, fitView, applyLayout])

  // Lay out again whenever the set of tables (or their RLS state) changes, then fit the view
  // biome-ignore lint/correctness/useExhaustiveDependencies: switching layoutMode lays out in handleAutoLayout
  useEffect(() => {
    const layouted = applyLayout(layoutMode, initialNodes, initialEdges)
    setNodes(layouted.nodes as typeof initialNodes)
    setEdges(layouted.edges)
    const timer = setTimeout(() => fitView({ padding: 0.06, duration: 300 }), 80)
    return () => clearTimeout(timer)
  }, [initialNodes, initialEdges, applyLayout, setNodes, setEdges])

  const onPaneClick = useCallback(() => {
    onSelectTable(null)
    setHoveredNodeId(null)
  }, [onSelectTable])

  // Dim/highlight edges based on hovered node
  const displayEdges = useMemo(() => {
    if (!hoveredNodeId) return edges
    return edges.map((edge) => {
      const isConnected = edge.source === hoveredNodeId || edge.target === hoveredNodeId
      return {
        ...edge,
        style: {
          ...edge.style,
          opacity: isConnected ? 1 : 0.08,
          strokeWidth: isConnected ? 3 : 1,
        },
        animated: isConnected && (edge.animated ?? false),
      }
    })
  }, [edges, hoveredNodeId])

  const onNodeMouseEnter = useCallback((_: ReactMouseEvent, node: Node) => {
    setHoveredNodeId(node.id)
  }, [])

  const onNodeMouseLeave = useCallback(() => {
    setHoveredNodeId(null)
  }, [])

  // Apply selection state as a cheap derived pass — never triggers a layout rebuild
  const nodesWithSelection = useMemo(
    () =>
      nodes.map((n) => ({
        ...n,
        data: { ...n.data, isSelected: n.id === selectedTable },
      })),
    [nodes, selectedTable]
  )

  if (tables.length === 0) {
    return (
      <div className="flex items-center justify-center h-full min-h-[400px] text-muted-foreground">
        <div className="text-center space-y-3">
          <p className="text-lg font-medium">No schema loaded</p>
          <p className="text-sm">
            Connect to a Supabase project and fetch the schema to visualize your database.
          </p>
        </div>
      </div>
    )
  }

  return (
    <div className="size-full min-h-[400px]">
      <ReactFlow
        nodes={nodesWithSelection}
        edges={displayEdges}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onPaneClick={onPaneClick}
        onNodeMouseEnter={onNodeMouseEnter}
        onNodeMouseLeave={onNodeMouseLeave}
        nodeTypes={nodeTypes}
        fitView
        fitViewOptions={{ padding: 0.06 }}
        minZoom={0.1}
        maxZoom={2}
        attributionPosition="bottom-left"
        proOptions={{ hideAttribution: true }}
      >
        <Background
          variant={BackgroundVariant.Dots}
          gap={20}
          size={1.5}
          color="var(--canvas-dots)"
        />
        <Controls position="bottom-right" />
        <Panel position="bottom-left">
          <Button
            size="sm"
            variant="soft"
            onClick={handleAutoLayout}
            className="text-xs"
            title="Cycle layout: Top→Bottom → Left→Right → Force"
          >
            Layout:{' '}
            {layoutMode === 'TB' ? 'top down' : layoutMode === 'LR' ? 'left to right' : 'force'}
          </Button>
        </Panel>
      </ReactFlow>
    </div>
  )
}

// ─── Main Component (wrapped in ReactFlowProvider) ───

export function SchemaDiagram(props: SchemaDiagramProps) {
  return (
    <ReactFlowProvider>
      <SchemaDiagramInner {...props} />
    </ReactFlowProvider>
  )
}

export default SchemaDiagram
