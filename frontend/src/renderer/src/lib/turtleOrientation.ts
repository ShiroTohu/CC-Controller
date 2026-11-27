// World heading: Minecraft north is -Z, east is +X.
export const turtleHeadingYaw: Record<string, number> = {
  north: 0,
  east: -Math.PI / 2,
  south: Math.PI,
  west: Math.PI / 2
}

// The bundled GLB's screen/front is authored along +X. Normalize it to -Z
// before applying the world heading. Do not rotate the separate -Z indicator.
export const TURTLE_MODEL_YAW = Math.PI / 2
