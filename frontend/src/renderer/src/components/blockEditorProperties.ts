import type { BlockData, BlockState } from './BlockData'

export type PropertyValue = string | number | boolean
export type PropertyEdits = Record<string, PropertyValue | null>
export interface EditableBlockData extends BlockData {
  state_revision: string
  editable: boolean
}
export interface BlockProperty {
  key: string
  type: 'string' | 'number' | 'boolean'
  options?: readonly PropertyValue[]
}

const cardinal = ['north', 'east', 'south', 'west']
const bool = [false, true]

function buttonPowerKey(block: BlockData): 'powered' | 'pressed' {
  const state = block.manual_state ?? {}
  if (state.pressed !== undefined) return 'pressed'
  if (state.powered !== undefined || block.state?.powered !== undefined) return 'powered'
  return block.state?.pressed === undefined ? 'powered' : 'pressed'
}

/** Editor suggestions only. The server remains authoritative for validation. */
export function blockEditorProperties(block: BlockData, inferred?: BlockState): BlockProperty[] {
  const properties = new Map<string, BlockProperty>()
  const choice = (key: string, options: readonly PropertyValue[]): void => {
    properties.set(key, { key, type: typeof options[0] as BlockProperty['type'], options })
  }
  const name = block.name.slice(block.name.indexOf(':') + 1)
  if (name.endsWith('_slab')) {
    choice('type', ['bottom', 'top', 'double'])
    choice('waterlogged', bool)
  }
  if (name.endsWith('_stairs')) {
    choice('facing', cardinal)
    choice('half', ['bottom', 'top'])
    choice('shape', ['straight', 'inner_left', 'inner_right', 'outer_left', 'outer_right'])
    choice('waterlogged', bool)
  }
  if (name.endsWith('_button') || name === 'lever') {
    choice('face', ['floor', 'wall', 'ceiling'])
    choice('facing', cardinal)
    choice(name.endsWith('_button') ? buttonPowerKey(block) : 'powered', bool)
  }
  if (name.endsWith('wall_torch') || name === 'ladder') choice('facing', cardinal)
  if (name === 'lantern' || name === 'soul_lantern') {
    choice('hanging', bool)
    choice('waterlogged', bool)
  }
  if (name === 'redstone_torch' || name === 'redstone_wall_torch') choice('lit', bool)
  if (name.endsWith('_door') || name.endsWith('_trapdoor')) {
    choice('facing', cardinal)
    choice('half', name.endsWith('_trapdoor') ? ['bottom', 'top'] : ['lower', 'upper'])
    choice('open', bool)
    choice('powered', bool)
    if (name.endsWith('_trapdoor')) choice('waterlogged', bool)
    else choice('hinge', ['left', 'right'])
  }
  if (name.endsWith('_pressure_plate')) {
    if (name.includes('weighted'))
      choice(
        'power',
        Array.from({ length: 16 }, (_, i) => i)
      )
    else choice('powered', bool)
  }
  if (name === 'wheat')
    choice(
      'age',
      Array.from({ length: 8 }, (_, i) => i)
    )
  if (
    /_(log|wood|hyphae)$/.test(name) ||
    /^(?:stripped_)?(?:crimson|warped)_stem$/.test(name) ||
    name === 'bamboo_block' ||
    name === 'stripped_bamboo_block'
  )
    choice('axis', ['x', 'y', 'z'])
  if (
    [
      'tall_grass',
      'large_fern',
      'sunflower',
      'lilac',
      'rose_bush',
      'peony',
      'pitcher_plant',
      'tall_seagrass'
    ].includes(name)
  )
    choice('half', ['lower', 'upper'])

  // Never hide properties of modded or newly introduced families. Unknown scalar
  // fields retain their observed type rather than coercing every edit to text.
  for (const [key, value] of Object.entries({
    ...inferred,
    ...block.state,
    ...block.manual_state
  })) {
    if (name.endsWith('_button') && (key === 'powered' || key === 'pressed')) continue
    if (!properties.has(key))
      properties.set(key, { key, type: typeof value as BlockProperty['type'] })
  }
  return [...properties.values()].sort((a, b) => a.key.localeCompare(b.key))
}

export function blockPropertyValue(
  block: BlockData,
  key: string,
  inferred?: BlockState
): { value: PropertyValue | undefined; status: string } {
  if (block.manual_state?.[key] !== undefined)
    return { value: block.manual_state[key], status: 'Set manually — awaiting turtle confirmation' }
  const observed =
    block.name.endsWith('_button') && (key === 'powered' || key === 'pressed')
      ? (block.state?.[key] ?? block.state?.[key === 'powered' ? 'pressed' : 'powered'])
      : block.state?.[key]
  if (observed !== undefined) return { value: observed, status: 'Verified by turtle' }
  if (key === 'facing' && block.direction)
    return { value: block.direction, status: 'Recorded facing' }
  if (inferred?.[key] !== undefined)
    return { value: inferred[key], status: 'Inferred — unverified' }
  return { value: undefined, status: 'Unknown' }
}

export function blockCoordinates(block: Pick<BlockData, 'x' | 'y' | 'z'>): string {
  return `${block.x},${block.y},${block.z}`
}
