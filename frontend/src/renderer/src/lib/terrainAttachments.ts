import type { BlockData, BlockState } from '../components/BlockData'
import {
  isIronBars,
  isTerrainLantern,
  isTerrainTorch,
  terrainBlockBoxes,
  terrainSignMount
} from './terrainBlockShapes.ts'
import { crossPlant } from './terrainPlants.ts'
import { blockStateFlag } from './blockState.ts'

const directions = ['north', 'east', 'south', 'west'] as const
const offsets = [
  [0, 0, -1],
  [1, 0, 0],
  [0, 0, 1],
  [-1, 0, 0]
] as const
const idOf = (name: string): string => name.slice(name.indexOf(':') + 1)

/** Cheap prefilter for the parent chunk/known-air mux. */
export function isOrientationAttachment(name: string): boolean {
  return (
    isTerrainTorch(name) ||
    isTerrainLantern(name) ||
    /(?:^|_)(?:button|lever|ladder|sign)$/.test(idOf(name))
  )
}

type Candidate = { state: Record<string, string | boolean>; support: readonly number[] }
type NeighborLookup = (x: number, y: number, z: number) => BlockData | null | undefined

/**
 * Unknown neighbors remain possible supports. Occupancy alone does not make a
 * flower, fluid or thin fixture a sturdy support. Partial models must expose
 * the required face (or the top center for standing torches/lanterns).
 */
function supports(
  block: BlockData,
  offset: readonly number[],
  center: boolean
): boolean | undefined {
  const id = idOf(block.name)
  if (
    crossPlant(block.name) ||
    isOrientationAttachment(block.name) ||
    id === 'bubble_column' ||
    /(?:^|_)(?:air|water|lava|fire|vine|vines|rail|carpet|pressure_plate|wire|tripwire|repeater|comparator|sign|banner)$/.test(
      id
    )
  )
    return false
  // These occupied blocks have non-full support shapes not modeled here. Keep
  // them possible but unconfirmed rather than falsely treating them as cubes.
  if (
    /(?:^|_)(?:chest|hopper|cauldron|bed|anvil|cake|cactus|farmland|dirt_path|enchanting_table|honey_block|chain)$/.test(
      id
    )
  )
    return undefined
  if (center && offset[1] === -1 && /_(?:fence|wall)$/.test(id)) return true
  if (id.endsWith('_slab') && !['top', 'bottom', 'double'].includes(String(block.state?.type)))
    return undefined
  if (id.endsWith('_stairs') && (!block.state?.half || !(block.state?.facing ?? block.direction)))
    return undefined
  const boxes = terrainBlockBoxes(block)
  if (!boxes) {
    // No full-face guarantee for unverified partial blocks.
    if (/(?:door|gate|fence|wall|pane|bars|snow)$/.test(id)) return undefined
    return true
  }
  const axis = offset.findIndex((value) => value !== 0)
  const plane = offset[axis] < 0 ? 16 : 0
  const u = (axis + 1) % 3,
    v = (axis + 2) % 3
  const rects = boxes.filter((box) => box[axis + (plane === 16 ? 3 : 0)] === plane)
  // All boundaries are model units. Partitioning covers unions of stair boxes
  // without confusing "some occupied volume" with a full support face.
  const lo = center ? 7 : 0,
    hi = center ? 9 : 16
  const grid = (a: number): number[] =>
    [
      ...new Set([
        lo,
        hi,
        ...rects.flatMap((box) => [box[a], box[a + 3]]).filter((n) => n > lo && n < hi)
      ])
    ].sort((a, b) => a - b)
  const us = grid(u),
    vs = grid(v)
  for (let i = 0; i + 1 < us.length; i++)
    for (let j = 0; j + 1 < vs.length; j++)
      if (
        !rects.some(
          (box) =>
            box[u] <= us[i] && box[u + 3] >= us[i + 1] && box[v] <= vs[j] && box[v + 3] >= vs[j + 1]
        )
      )
        return false
  return true
}

function horizontalConnections(
  block: BlockData,
  neighborAt: NeighborLookup
): BlockState | undefined {
  const id = idOf(block.name)
  const bars = isIronBars(block.name)
  const connections: Record<string, boolean> = {}
  directions.forEach((direction, side) => {
    if (blockStateFlag(block.state?.[direction]) !== undefined) return
    const offset = offsets[side]
    const neighbor = neighborAt(block.x + offset[0], block.y, block.z + offset[2])
    if (!neighbor) return
    const other = idOf(neighbor.name)
    if (bars && (other.endsWith('_pane') || other.endsWith('_bars') || other.endsWith('_wall'))) {
      connections[direction] = true
      return
    }
    if (other.endsWith('_fence')) {
      // Wooden fences can join one another, but not nether brick fences.
      if (!bars && (other === 'nether_brick_fence') === (id === 'nether_brick_fence'))
        connections[direction] = true
      return
    }
    if (other.endsWith('_fence_gate')) {
      const facing = directions.findIndex(
        (value) => value === (neighbor.state?.facing ?? neighbor.direction)
      )
      if (!bars && facing >= 0 && facing % 2 !== side % 2) connections[direction] = true
      return
    }
    if (/(?:^|_)(?:leaves|shulker_box|glass|ice|trapdoor|barrier)$/.test(other)) return
    if (supports(neighbor, offset, false) === true) connections[direction] = true
  })
  return Object.keys(connections).length ? connections : undefined
}

/**
 * Return only display-inferred properties, never observed/default state.
 * null = observed air; undefined = unobserved (not evidence of air).
 * A floor/ceiling button is rotationally ambiguous even with a sole support.
 */
export function inferAttachmentState(
  block: BlockData,
  neighborAt: NeighborLookup
): BlockState | undefined {
  const id = idOf(block.name),
    known = block.state ?? {}
  if (id.endsWith('_fence') || isIronBars(block.name))
    return horizontalConnections(block, neighborAt)
  if (!isOrientationAttachment(block.name)) return undefined
  const sign = terrainSignMount(block.name)
  const facing = known.facing ?? block.direction
  if (sign === 'floor' || sign === 'hanging' || (sign === 'legacy' && known.rotation !== undefined))
    return undefined
  const candidates: Candidate[] = []
  const wall = (): void => {
    directions.forEach((direction, i) =>
      candidates.push({
        state:
          id.endsWith('button') || id === 'lever' || sign === 'legacy'
            ? { face: 'wall', facing: direction }
            : { facing: direction },
        // Vanilla wall-facing points AWAY from the supporting block.
        support: offsets[(i + 2) % 4]
      })
    )
  }
  let center = false
  if (isTerrainTorch(block.name)) {
    if (id.includes('wall_torch')) wall()
    else {
      center = true
      candidates.push({ state: {}, support: [0, -1, 0] })
    }
  } else if (id.endsWith('button') || id === 'lever') {
    wall()
    for (const direction of directions) {
      candidates.push({ state: { face: 'floor', facing: direction }, support: [0, -1, 0] })
      candidates.push({ state: { face: 'ceiling', facing: direction }, support: [0, 1, 0] })
    }
  } else if (id === 'ladder') wall()
  else if (sign === 'wall' || sign === 'legacy') {
    wall()
    if (sign === 'legacy') candidates.push({ state: { face: 'floor' }, support: [0, -1, 0] })
  } else if (sign === 'wall-hanging') {
    // The ends of the bracket attach sideways. Opposite facings share a
    // bracket axis, so support can establish the axis but not the front.
    directions.forEach((direction, i) => {
      const state = { facing: direction, axis: i % 2 ? 'x' : 'z' }
      candidates.push({ state, support: offsets[(i + 1) % 4] })
      candidates.push({ state, support: offsets[(i + 3) % 4] })
    })
  } else if (isTerrainLantern(block.name)) {
    center = true
    candidates.push({ state: { hanging: false }, support: [0, -1, 0] })
    candidates.push({ state: { hanging: true }, support: [0, 1, 0] })
  }
  let confirmedSupport = false
  const viable = candidates.filter(({ state, support }) => {
    if (
      Object.entries(state).some(([key, value]) => {
        const observed =
          key === 'facing'
            ? facing
            : typeof value === 'boolean'
              ? blockStateFlag(known[key])
              : known[key]
        return observed !== undefined && observed !== null && observed !== value
      })
    )
      return false
    const neighbor = neighborAt(block.x + support[0], block.y + support[1], block.z + support[2])
    let sturdy = neighbor
      ? supports(neighbor, support, center || (sign === 'legacy' && support[1] < 0))
      : undefined
    if (neighbor && sign) {
      if (idOf(neighbor.name).endsWith('door')) return false
      // Ordinary signs check whether the supporting block is solid. They do
      // not require the full face needed by a hanging bracket.
      if (sign !== 'wall-hanging' && /^minecraft:.*_(?:slab|stairs)$/.test(neighbor.name))
        sturdy = true
      if (sign === 'wall-hanging' && terrainSignMount(neighbor.name) === sign) {
        const neighborFacing = neighbor.state?.facing ?? neighbor.direction
        const side = directions.indexOf(neighborFacing as (typeof directions)[number])
        sturdy = side < 0 ? undefined : (side % 2 ? 'x' : 'z') === state.axis
      }
    }
    if (sturdy === true) confirmedSupport = true
    return neighbor === undefined || (neighbor !== null && sturdy !== false)
  })
  if (!viable.length || !confirmedSupport) return undefined
  const inferred: Record<string, string | boolean> = {}
  for (const [key, value] of Object.entries(viable[0].state)) {
    if (
      known[key] === undefined &&
      !(key === 'facing' && facing) &&
      viable.every((candidate) => candidate.state[key] === value)
    )
      inferred[key] = value
  }
  return Object.keys(inferred).length ? inferred : undefined
}

/** A meshing copy only: recorded/manual state always wins. */
export function attachmentDisplayBlock(
  block: BlockData,
  neighborAt: Parameters<typeof inferAttachmentState>[1]
): BlockData {
  if (block.name.endsWith('_door')) {
    const adjacent = (dy: number): BlockData | undefined => {
      const other = neighborAt(block.x, block.y + dy, block.z)
      return other?.name === block.name ? other : undefined
    }
    const below = adjacent(-1)
    const half = block.state?.half ?? (below && below.state?.half !== 'upper' ? 'upper' : 'lower')
    const mate = half === 'upper' ? below : adjacent(1)
    const state = { ...(mate?.state?.half !== half ? mate?.state : {}), ...block.state, half }
    return { ...block, state, direction: block.direction ?? mate?.direction ?? null }
  }
  const inferred = inferAttachmentState(block, neighborAt)
  return inferred ? { ...block, state: { ...inferred, ...block.state } } : block
}
