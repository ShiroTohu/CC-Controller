export const VIEWPORT_MODES = ['object', 'mining', 'build', 'pathfinding'] as const
export const PATHFINDING_COLOR = '#f2cf54'
export const BUILD_COLOR = '#65cb82'
export type InteractionMode = (typeof VIEWPORT_MODES)[number]
export type JobMode = Exclude<InteractionMode, 'object'>
export const MODE_LABELS: Record<InteractionMode, string> = {
  object: 'Object',
  mining: 'Mining',
  build: 'Build',
  pathfinding: 'Pathfinding'
}

export function viewportModeShortcut(
  event: Pick<
    KeyboardEvent,
    'code' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey' | 'isComposing' | 'defaultPrevented'
  >,
  inViewport: boolean,
  editingText: boolean,
  blocked: boolean
): boolean {
  return (
    inViewport &&
    !editingText &&
    !blocked &&
    !event.defaultPrevented &&
    !event.isComposing &&
    event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey &&
    !event.metaKey &&
    event.code === 'Tab'
  )
}
