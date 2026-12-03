export const MAX_FLUID_FRAMES = 128

interface TextureAnimation {
  width: number
  height: number
  columns: number
  frames: { index: number; ticks: number }[]
  interpolate: boolean
}

const positiveInteger = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 0x7fffffff

/** Minecraft Java uses 20 ticks per second for its texture animations. */
export function textureAnimation(
  section: unknown,
  imageWidth: number,
  imageHeight: number
): TextureAnimation | null {
  if (!section || typeof section !== 'object' || Array.isArray(section)) return null
  const { width, height, frametime, frames, interpolate } = section as Record<string, unknown>
  if (
    (width !== undefined && !positiveInteger(width)) ||
    (height !== undefined && !positiveInteger(height))
  )
    return null
  const square = Math.min(imageWidth, imageHeight)
  const frameWidth = width ?? (height === undefined ? square : imageWidth)
  const frameHeight = height ?? (width === undefined ? square : imageHeight)
  if (
    !frameWidth ||
    !frameHeight ||
    frameWidth > 1024 ||
    frameHeight > 1024 ||
    imageWidth % frameWidth ||
    imageHeight % frameHeight
  )
    return null
  const columns = imageWidth / frameWidth
  const count = columns * (imageHeight / frameHeight)
  if (count < 2 || count > MAX_FLUID_FRAMES) return null

  const ticks = positiveInteger(frametime) ? frametime : 1
  const order: TextureAnimation['frames'] = []
  if (Array.isArray(frames) && frames.length) {
    if (frames.length > 4096) return null
    for (const frame of frames) {
      const index: unknown = typeof frame === 'number' ? frame : frame?.index
      const duration: unknown = typeof frame === 'number' ? undefined : frame?.time
      if (
        typeof index !== 'number' ||
        !Number.isInteger(index) ||
        index < 0 ||
        index >= count ||
        (duration !== undefined && !positiveInteger(duration))
      )
        continue
      order.push({ index, ticks: duration ?? ticks })
    }
  } else {
    for (let index = 0; index < count; index++) order.push({ index, ticks })
  }
  return order.length
    ? {
        width: frameWidth,
        height: frameHeight,
        columns,
        frames: order,
        interpolate: interpolate === true
      }
    : null
}

export function animationFrameAt(ticks: number, endTicks: number[]): number {
  const position = ticks % endTicks[endTicks.length - 1]
  let start = 0
  let end = endTicks.length - 1
  while (start < end) {
    const middle = Math.floor((start + end) / 2)
    if (position < endTicks[middle]) end = middle
    else start = middle + 1
  }
  return start
}
