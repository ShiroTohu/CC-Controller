// World heading: Minecraft north is -Z, east is +X.
export const turtleHeadingYaw: Record<string, number> = {
  north: 0,
  east: -Math.PI / 2,
  south: Math.PI,
  west: Math.PI / 2
}

// The bundled GLB's screen/front is authored along +X. Normalize it to -Z
// before applying the world heading.
export const TURTLE_MODEL_YAW = Math.PI / 2

export interface TurtleTurn {
  from: number
  to: number
  duration: number
}

/** Maintain angular speed when a coalesced update spans multiple quarter turns. */
export function createTurtleTurn(
  from: number,
  direction: string | null,
  turnDurationMs?: number | null
): TurtleTurn {
  const target = turtleHeadingYaw[direction || 'north'] || 0
  const angle = Math.atan2(Math.sin(target - from), Math.cos(target - from))
  const measured =
    typeof turnDurationMs === 'number' && Number.isFinite(turnDurationMs)
      ? Math.max(1, Math.min(60000, turnDurationMs))
      : 400
  return { from, to: from + angle, duration: ((measured / 1000) * Math.abs(angle)) / (Math.PI / 2) }
}

export function sampleTurtleTurn(turn: TurtleTurn, elapsed: number): number {
  if (turn.duration < 1e-8) return turn.to
  const t = Math.max(0, Math.min(1, elapsed / turn.duration))
  return turn.from + (turn.to - turn.from) * t * t * (3 - 2 * t)
}
