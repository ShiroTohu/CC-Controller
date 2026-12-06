import type { BlockData, BlockState } from '../components/BlockData'
import { blockStateFlag } from './blockState.ts'
import { flowerPotPlant, isFlowerPot } from './terrainPlants.ts'

// Minecraft model units, with the block extending from 0 to 16 on each axis.
export type Bounds = [number, number, number, number, number, number]
const directions = ['north', 'east', 'south', 'west']
const offsets = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0]
]

const cauldron: Bounds[] = [
  [0, 3, 0, 2, 16, 16],
  [14, 3, 0, 16, 16, 16],
  [2, 3, 0, 14, 16, 2],
  [2, 3, 14, 14, 16, 16],
  [2, 3, 2, 14, 4, 14],
  [0, 0, 0, 4, 3, 2],
  [0, 0, 2, 2, 3, 4],
  [12, 0, 0, 16, 3, 2],
  [14, 0, 2, 16, 3, 4],
  [0, 0, 14, 4, 3, 16],
  [0, 0, 12, 2, 3, 14],
  [12, 0, 14, 16, 3, 16],
  [14, 0, 12, 16, 3, 14]
]

const flowerPot: Bounds[] = [
  [5, 0, 5, 6, 6, 11],
  [10, 0, 5, 11, 6, 11],
  [6, 0, 5, 10, 6, 6],
  [6, 0, 10, 10, 6, 11],
  [6, 0, 6, 10, 4, 10]
]

const hopperBowl: Bounds[] = [
  [0, 10, 0, 16, 11, 16],
  [0, 11, 0, 2, 16, 16],
  [14, 11, 0, 16, 16, 16],
  [2, 11, 0, 14, 16, 2],
  [2, 11, 14, 14, 16, 16],
  [4, 4, 4, 12, 10, 12]
]

const anvil: Bounds[] = [
  [2, 0, 2, 14, 4, 14],
  [4, 4, 3, 12, 5, 13],
  [6, 5, 4, 10, 10, 12],
  [3, 10, 0, 13, 16, 16]
]

function rotate([x, y, z, right, top, back]: Bounds, facing: number): Bounds {
  switch (facing % 4) {
    case 1:
      return [16 - back, y, x, 16 - z, top, right]
    case 2:
      return [16 - right, y, 16 - back, 16 - x, top, 16 - z]
    case 3:
      return [z, y, 16 - right, back, top, 16 - x]
    default:
      return [x, y, z, right, top, back]
  }
}

function stairs(state: BlockState, facing: number): Bounds[] | undefined {
  if (facing < 0 || (state.half !== 'top' && state.half !== 'bottom')) return undefined
  const base = state.half === 'top' ? 8 : 0
  const step = 8 - base
  const boxes: Bounds[] = [[0, base, 0, 16, base + 8, 16]]
  const shape = typeof state.shape === 'string' ? state.shape : 'straight'
  const [dx, dz] = offsets[facing]
  const [sx, sz] = offsets[(facing + (shape.endsWith('_left') ? 3 : 1)) % 4]
  for (const x of [-1, 1])
    for (const z of [-1, 1]) {
      const forward = x * dx + z * dz > 0
      const side = x * sx + z * sz > 0
      const filled = shape.startsWith('outer_')
        ? forward && side
        : forward || (shape.startsWith('inner_') && side)
      if (filled) boxes.push([x * 4 + 4, step, z * 4 + 4, x * 4 + 12, step + 8, z * 4 + 12])
    }
  return boxes
}

function fenceGate(open: boolean, facing: number, lowered: boolean): Bounds[] {
  const height = lowered ? 3 : 0
  const boxes: Bounds[] = [
    [0, 5 - height, 7, 2, 16 - height, 9],
    [14, 5 - height, 7, 16, 16 - height, 9]
  ]
  for (const y of [6 - height, 12 - height]) {
    if (open) boxes.push([0, y, 0, 2, y + 3, 7], [14, y, 0, 16, y + 3, 7])
    else boxes.push([2, y, 7, 14, y + 3, 9])
  }
  return boxes.map((box) => rotate(box, facing))
}

function connections(state: BlockState, kind: string): Bounds[] {
  const boxes: Bounds[] = []
  const pane = kind === 'pane' || kind === 'bars'
  const wall = kind === 'wall'
  const half = pane ? 1 : wall ? 3 : 2
  if (!wall || state.up !== false) {
    const post = wall ? 4 : half
    boxes.push([8 - post, 0, 8 - post, 8 + post, 16, 8 + post])
  }
  directions.forEach((direction, side) => {
    const connected = state[direction]
    if (!blockStateFlag(connected) && connected !== 'low' && connected !== 'tall') return
    if (pane || wall) {
      boxes.push(
        rotate([8 - half, 0, 0, 8 + half, wall && connected !== 'tall' ? 14 : 16, 8], side)
      )
    } else {
      for (const y of [6, 12]) boxes.push(rotate([7, y, 0, 9, y + 3, 8], side))
    }
  })
  return boxes
}

/** Stable display choice, independent of mesh order, reloads and neighboring data. */
export function stairFacing(block: BlockData): number {
  const known = directions.indexOf(String(block.state?.facing ?? block.direction))
  if (known >= 0) return known
  let hash = 2166136261
  for (const char of `${block.name}:${block.x},${block.y},${block.z}`)
    hash = Math.imul(hash ^ char.charCodeAt(0), 16777619)
  return (hash >>> 0) % 4
}

export function isTerrainTorch(name: string): boolean {
  return /(?:^|[:_])torch(?:_on|_off)?$/.test(name)
}

export function isTerrainLantern(name: string): boolean {
  const id = name.slice(name.indexOf(':') + 1)
  return /(?:^|_)lantern$/.test(id) && id !== 'sea_lantern' && id !== 'jack_o_lantern'
}

export function isDirtPath(name: string): boolean {
  return /^(?:minecraft:)?(?:dirt|grass)_path$/.test(name)
}

export function isDecoratedPot(name: string): boolean {
  return name === 'minecraft:decorated_pot' || name === 'decorated_pot'
}

export function isIronBars(name: string): boolean {
  return name === 'minecraft:iron_bars' || name === 'iron_bars'
}

function ironBars(state: BlockState): Bounds[] {
  const boxes: Bounds[] = [[7, 0, 7, 9, 16, 9]]
  directions.forEach((direction, side) => {
    if (!blockStateFlag(state[direction])) return
    const joint = side < 2 ? 2 : 12
    boxes.push(
      rotate([7, 0, 2, 9, 16, 4], side),
      rotate([7, 7, 0, 9, 9, 4], side),
      rotate([7, joint, 4, 9, joint + 2, 8], side)
    )
  })
  return boxes
}

export function terrainSignMount(
  name: string
): 'floor' | 'wall' | 'hanging' | 'wall-hanging' | 'legacy' | undefined {
  const id = name.slice(name.indexOf(':') + 1)
  if (id === 'sign') return 'legacy'
  if (/(?:^|_)wall_hanging_sign$/.test(id)) return 'wall-hanging'
  if (/(?:^|_)hanging_sign$/.test(id)) return 'hanging'
  if (/(?:^|_)wall_sign$/.test(id)) return 'wall'
  return id.endsWith('_sign') ? 'floor' : undefined
}

export function terrainSignAngle(block: BlockData): number {
  const mount = terrainSignMount(block.name)
  if (
    mount === 'wall' ||
    mount === 'wall-hanging' ||
    (mount === 'legacy' && block.state?.face === 'wall')
  )
    return 0
  const rotation = Number(block.state?.rotation)
  return Number.isInteger(rotation) && rotation >= 0 && rotation < 16 ? (rotation * Math.PI) / 8 : 0
}

/** Partial models use observed properties first, then display-only defaults. */
export function terrainBlockBoxes(block: BlockData): Bounds[] | undefined {
  const { name, state: observed, direction } = block
  const state = observed ?? {}
  if (name === 'minecraft:light' || name === 'light') return []
  if (isIronBars(name)) return ironBars(state)
  if (isDirtPath(name)) return [[0, 0, 0, 16, 15, 16]]
  if (isFlowerPot(name)) {
    const plant = flowerPotPlant(name)
    if (plant === 'cactus') return [...flowerPot, [7, 4, 7, 9, 14, 9]]
    if (plant === 'bamboo') return [...flowerPot, [7, 4, 7, 9, 16, 9]]
    return flowerPot
  }
  if (isDecoratedPot(name)) {
    return [
      [1, 0, 1, 15, 16, 15],
      [5, 16, 5, 11, 17, 11],
      [4, 17, 4, 12, 18, 12],
      [4, 18, 4, 5, 20, 12],
      [11, 18, 4, 12, 20, 12],
      [5, 18, 4, 11, 20, 5],
      [5, 18, 11, 11, 20, 12]
    ]
  }
  if (isTerrainTorch(name)) {
    // Wall-torch vertices are tilted by the mesher. This marker keeps small
    // fixtures from occluding adjacent full cubes.
    return [[7, 0, 7, 9, 10, 9]]
  }
  const kind = name
    .slice(name.indexOf(':') + 1)
    .split('_')
    .at(-1)
  const facing = directions.indexOf(String(state.facing ?? direction))
  const powered = blockStateFlag(state.powered)
  const open = blockStateFlag(state.open)
  if (/^(?:minecraft:)?hopper$/.test(name)) {
    const pipe: Bounds = facing < 0 ? [6, 0, 6, 10, 4, 10] : rotate([6, 4, 0, 10, 8, 4], facing)
    return [...hopperBowl, pipe]
  }
  if (/^(?:minecraft:)?(?:(?:chipped|damaged)_)?anvil$/.test(name)) {
    return facing % 2 === 1 ? anvil.map((box) => rotate(box, 1)) : anvil
  }
  if (name.endsWith('_pressure_plate') || name === 'pressure_plate') {
    const pressed = powered || Number(state.power) > 0
    return [[1, 0, 1, 15, pressed ? 0.5 : 1, 15]]
  }
  switch (kind) {
    case 'sign': {
      const mount = terrainSignMount(name)
      if (mount === 'wall' || (mount === 'legacy' && state.face === 'wall'))
        return [rotate([0, 4 + 1 / 3, 14 + 1 / 3, 16, 12 + 1 / 3, 15 + 2 / 3], Math.max(0, facing))]
      if (mount === 'hanging' || mount === 'wall-hanging') {
        const boxes: Bounds[] = [
          [1, 0, 7, 15, 10, 9],
          [2, 10, 7.5, 3, mount === 'wall-hanging' ? 14 : 16, 8.5],
          [13, 10, 7.5, 14, mount === 'wall-hanging' ? 14 : 16, 8.5]
        ]
        if (mount === 'wall-hanging') {
          boxes.push([0, 14, 6, 16, 16, 10])
          const turn = facing < 0 && state.axis === 'x' ? 1 : Math.max(0, facing) % 2
          return boxes.map((box) => rotate(box, turn))
        }
        return boxes
      }
      return [
        [0, 8, 7 + 1 / 3, 16, 16, 8 + 2 / 3],
        [7 + 1 / 3, 0, 7 + 1 / 3, 8 + 2 / 3, 8, 8 + 2 / 3]
      ]
    }
    case 'carpet':
      return [[0, 0, 0, 16, 1, 16]]
    case 'cauldron':
      return cauldron
    case 'slab':
      if (state.type === 'top') return [[0, 8, 0, 16, 16, 16]]
      return state.type === 'double' ? undefined : [[0, 0, 0, 16, 8, 16]]
    case 'stairs':
      return stairs({ ...state, half: state.half ?? 'bottom' }, stairFacing(block))
    case 'button': {
      const depth = (blockStateFlag(state.pressed) ?? powered) ? 1 : 2
      const turn = Math.max(0, facing)
      if (state.face === 'floor') return [rotate([5, 0, 6, 11, depth, 10], turn)]
      if (state.face === 'ceiling') return [rotate([5, 16 - depth, 6, 11, 16, 10], turn)]
      return [rotate([5, 6, 16 - depth, 11, 10, 16], turn)]
    }
    case 'lever': {
      const turn = Math.max(0, facing)
      const boxes: Bounds[] =
        state.face === 'floor'
          ? [
              [5, 0, 4, 11, 3, 12],
              [7, 3, powered ? 4 : 9, 9, 11, powered ? 6 : 11]
            ]
          : state.face === 'ceiling'
            ? [
                [5, 13, 4, 11, 16, 12],
                [7, 5, powered ? 4 : 9, 9, 13, powered ? 6 : 11]
              ]
            : [
                [5, 4, 13, 11, 12, 16],
                [7, powered ? 4 : 9, 5, 9, powered ? 6 : 11, 13]
              ]
      return boxes.map((box) => rotate(box, turn))
    }
    case 'door': {
      const offset = open ? (state.hinge === 'right' ? 1 : 3) : 2
      return [rotate([0, 0, 0, 16, 16, 3], Math.max(0, facing) + offset)]
    }
    case 'trapdoor':
      if (open === true && facing >= 0) return [rotate([0, 0, 13, 16, 16, 16], facing)]
      if (open === false && (state.half === 'bottom' || state.half === 'top')) {
        const lower = state.half === 'top' ? 13 : 0
        return [[0, lower, 0, 16, lower + 3, 16]]
      }
      return undefined
    case 'gate':
      if (name.endsWith('_fence_gate') && facing >= 0 && open !== undefined)
        return fenceGate(open, facing, blockStateFlag(state.in_wall) === true)
      return undefined
    case 'fence':
      return connections(state, kind)
    case 'wall':
    case 'pane':
    case 'bars':
      if (directions.some((direction) => Object.hasOwn(state, direction))) {
        const boxes = connections(state, kind)
        return boxes.length ? boxes : undefined
      }
      return undefined
    case 'ladder':
      return [rotate([0, 0, 14, 16, 16, 16], Math.max(0, facing))]
    case 'lantern': {
      if (!isTerrainLantern(name)) return undefined
      const hanging = blockStateFlag(state.hanging) === true
      const y = hanging ? 1 : 0
      return [
        [5, y, 5, 11, y + 7, 11],
        [6, y + 7, 6, 10, y + 9, 10],
        [7, y + 9, 7, 9, hanging ? 16 : 11, 9]
      ]
    }
    case 'snow':
      if (typeof state.layers === 'number' && state.layers >= 1 && state.layers < 8)
        return [[0, 0, 0, 16, state.layers * 2, 16]]
      return undefined
    default:
      return undefined
  }
}

/** Emit just the outside rectangles of a union of boxes. Internal faces never enter the mesh. */
export function forEachBlockShapeFace(
  boxes: Bounds[],
  emit: (
    axis: number,
    sign: number,
    plane: number,
    u0: number,
    v0: number,
    u1: number,
    v1: number
  ) => void
): void {
  const grid = [0, 1, 2].map((axis) =>
    [...new Set(boxes.flatMap((box) => [box[axis], box[axis + 3]]))].sort((a, b) => a - b)
  )
  const occupied = (cell: number[]): boolean =>
    boxes.some((box) =>
      cell.every(
        (index, axis) => grid[axis][index] >= box[axis] && grid[axis][index + 1] <= box[axis + 3]
      )
    )
  for (let x = 0; x + 1 < grid[0].length; x++)
    for (let y = 0; y + 1 < grid[1].length; y++)
      for (let z = 0; z + 1 < grid[2].length; z++) {
        const cell = [x, y, z]
        if (!occupied(cell)) continue
        for (let axis = 0; axis < 3; axis++) {
          const u = (axis + 1) % 3
          const v = (axis + 2) % 3
          for (const sign of [-1, 1]) {
            const adjacent = [...cell]
            adjacent[axis] += sign
            if (occupied(adjacent)) continue
            emit(
              axis,
              sign,
              grid[axis][cell[axis] + Number(sign > 0)],
              grid[u][cell[u]],
              grid[v][cell[v]],
              grid[u][cell[u] + 1],
              grid[v][cell[v] + 1]
            )
          }
        }
      }
}
