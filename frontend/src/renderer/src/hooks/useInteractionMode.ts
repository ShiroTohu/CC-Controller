import { createContext, useContext } from 'react'
import type { InteractionMode } from '../lib/viewportMode'

/** Shared integration seam for Build and Pathfinding tools; Map owns transitions.
 * A false result means an existing mining preview/boundary or control gate blocked it.
 */
export const ViewportInteractionContext = createContext<{
  interactionMode: InteractionMode
  changeInteractionMode: (mode: InteractionMode) => boolean
} | null>(null)

export function useInteractionMode(): React.ContextType<typeof ViewportInteractionContext> {
  return useContext(ViewportInteractionContext)
}
