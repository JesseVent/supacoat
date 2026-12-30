import { expect, test } from 'bun:test'
import { getLayoutedElements } from './schema-diagram'

const node = (id: string, minHeight: number) => ({
  id,
  position: { x: 0, y: 0 },
  data: {},
  style: { minHeight },
})
const edge = (source: string, target: string) => ({ id: `${source}-${target}`, source, target })

const linked = [node('a', 300), node('b', 300), node('c', 150), node('hub', 150)]
const links = [edge('a', 'c'), edge('b', 'c'), edge('a', 'hub'), edge('b', 'hub'), edge('c', 'hub')]

test('unlinked tables use free space under linked columns without overlapping', () => {
  const { nodes } = getLayoutedElements([...linked, node('view', 100)], links, 'LR')
  const view = nodes.find((n) => n.id === 'view')
  const others = nodes.filter((n) => n.id !== 'view')
  expect(others.map((n) => n.position.x)).toContain(view?.position.x)
  for (const n of others.filter((o) => o.position.x === view?.position.x)) {
    expect(n.position.y + n.style.minHeight).toBeLessThan(view?.position.y ?? 0)
  }
})

test('unlinked tables that do not fit still get their own column', () => {
  const { nodes } = getLayoutedElements([...linked, node('tall', 2000)], links, 'LR')
  const tall = nodes.find((n) => n.id === 'tall')
  const rest = nodes.filter((n) => n.id !== 'tall').map((n) => n.position.x)
  expect(tall?.position.x).toBeGreaterThan(Math.max(...rest))
})
