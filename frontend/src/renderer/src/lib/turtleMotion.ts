/** CC's default movement animation is eight game ticks, or 400ms at 20 TPS. */
export const DEFAULT_TICK_SPEED = 20
export function turtleStepSeconds(tickSpeed = DEFAULT_TICK_SPEED): number {
  return (
    8 / (Number.isFinite(tickSpeed) ? Math.max(1, Math.min(1000, tickSpeed)) : DEFAULT_TICK_SPEED)
  )
}

/** Exact critically damped integration: frame-rate independent, velocity-preserving retargets. */
export function smoothTurtleAxis(
  value: number,
  velocity: number,
  target: number,
  delta: number,
  tickSpeed = DEFAULT_TICK_SPEED
): [number, number] {
  if (delta <= 0) return [value, velocity]
  if (delta > 0.5) return [target, 0] // Never replay old motion after a suspended tab.
  const error = value - target
  const omega = 4.75 / turtleStepSeconds(tickSpeed)
  const decay = Math.exp(-omega * delta)
  const change = (velocity + omega * error) * delta
  const next = target + (error + change) * decay
  const nextVelocity = (velocity - omega * change) * decay
  if (
    (target - value) * (target - next) < 0 ||
    (Math.abs(next - target) < 0.0001 && Math.abs(nextVelocity) < 0.001)
  )
    return [target, 0]
  return [next, nextVelocity]
}
