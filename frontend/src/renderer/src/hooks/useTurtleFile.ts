import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../lib/api'
import type { TurtleFileSource } from '../components/TurtleFileTree'

export type OpenTurtleFile = { path: string; content: string }
type FileState = { key: string; file?: OpenTurtleFile; loading: boolean; error?: string }

/** Device/account-scoped, memory-only preview. Never replaces the local scratchpad. */
export function useTurtleFile(source?: TurtleFileSource): {
  file?: OpenTurtleFile
  loading: boolean
  error?: string
  open: (path: string) => Promise<void>
  close: () => void
} {
  const computer = source?.computer
  const key =
    source &&
    computer?.online &&
    computer.type === 'turtle' &&
    source.live &&
    computer.owner_id === source.ownerId
      ? `${source.ownerId}:${source.worldId}:${source.dimension}:${computer.id}:${!!computer.file_read}`
      : ''
  const [state, setState] = useState<FileState>({ key: '', loading: false })
  const generation = useRef(0)
  const invalidate = useCallback(() => {
    generation.current++
  }, [])
  useEffect(() => {
    setState({ key, loading: false })
    return invalidate
  }, [key, invalidate])
  const current: FileState = state.key === key && key ? state : { key, loading: false }
  return {
    file: current.file,
    loading: current.loading,
    error: current.error,
    close: () => {
      invalidate()
      setState({ key, loading: false })
    },
    open: async (path: string): Promise<void> => {
      if (!key || !source || !computer) return
      const token = ++generation.current
      if (!computer.file_read) {
        setState({
          ...current,
          key,
          loading: false,
          error: 'Update the turtle controller to open files.'
        })
        return
      }
      setState({ ...current, key, loading: true, error: undefined })
      try {
        const file = await api<OpenTurtleFile>(
          `/computers/${computer.id}/file?world_id=${source.worldId}&dimension=${encodeURIComponent(source.dimension)}`,
          'POST',
          { path }
        )
        if (generation.current === token) setState({ key, loading: false, file })
      } catch (error) {
        if (generation.current === token)
          setState({
            ...current,
            key,
            loading: false,
            error: error instanceof Error ? error.message : 'Cannot open this file'
          })
      }
    }
  }
}
