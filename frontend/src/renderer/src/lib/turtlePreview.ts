export const TURTLE_PREVIEW_FPS = 30
export const TURTLE_PREVIEW_TURN_SECONDS = 30
export const TURTLE_PREVIEW_CAMERA = {
  position: [1.55, 1.2, 1.55] as [number, number, number],
  fov: 35,
  near: 0.1,
  far: 10
}

export function advanceTurtlePreview(yaw: number, delta: number): number {
  // Do not jump ahead after a hidden tab or a delayed frame.
  const elapsed = Math.max(0, Math.min(delta, 0.1))
  return (yaw + ((Math.PI * 2) / TURTLE_PREVIEW_TURN_SECONDS) * elapsed) % (Math.PI * 2)
}
