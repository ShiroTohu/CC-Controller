export type BlockState = Readonly<Record<string, string | number | boolean>>

export interface BlockData {
  name: string
  x: number
  y: number
  z: number
  direction: string | null
  state?: BlockState | null
  manual_state?: BlockState | null
  state_revision?: string
}
