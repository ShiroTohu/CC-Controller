import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../lib/api'
import { editTurtleFile, isProtectedTurtlePath, turtleFileURL } from '../lib/turtleFiles'
import type { TurtleFileSource } from '../components/TurtleFileTree'

export type OpenTurtleFile = {
  id: number
  path: string
  content: string
  savedContent: string
  editable: boolean
}
type FileState = {
  key: string
  file?: OpenTurtleFile
  loading: boolean
  saving?: boolean
  error?: string
  saveError?: string
}

/** Device/account-scoped editor state, separate from the local scratchpad. */
export function useTurtleFile(source?: TurtleFileSource) {
  const computer = source?.computer
  const key =
    source &&
    computer?.online &&
    computer.type === 'turtle' &&
    source.live &&
    computer.owner_id === source.ownerId
      ? `${source.ownerId}:${source.worldId}:${source.dimension}:${computer.id}:${!!computer.file_read}:${!!computer.file_edit}`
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
  const file = current.file
  const mayClose = () =>
    !file ||
    file.content === file.savedContent ||
    window.confirm(`Discard unsaved changes to ${file.path}?`)
  return {
    file,
    loading: current.loading,
    saving: !!current.saving,
    error: current.error,
    saveError: current.saveError,
    close: () => {
      if (current.saving || !mayClose()) return
      invalidate()
      setState({ key, loading: false })
    },
    change: (content: string) => {
      if (file?.editable)
        setState((state) =>
          state.file?.id === file.id ? { ...state, file: { ...state.file, content } } : state
        )
    },
    rename: (from: string, to: string) => {
      setState((state) => {
        if (state.key !== key || !state.file) return state
        const { path } = state.file
        if (path !== from && !path.startsWith(`${from}/`)) return state
        return { ...state, file: { ...state.file, path: to + path.slice(from.length) } }
      })
    },
    deleted: (path: string) => {
      setState((state) =>
        state.key === key && state.file?.path === path ? { key, loading: false } : state
      )
    },
    save: async (): Promise<void> => {
      if (
        !key ||
        !source ||
        !computer?.file_edit ||
        !file?.editable ||
        current.loading ||
        current.saving ||
        file.content === file.savedContent
      )
        return
      if (file.content.includes('\0') || new TextEncoder().encode(file.content).length > 65536) {
        setState({ ...current, saveError: 'Files must be UTF-8 text up to 64 KiB.' })
        return
      }
      const token = generation.current
      setState({ ...current, saving: true, saveError: undefined })
      try {
        await editTurtleFile(computer.id, source.worldId, source.dimension, {
          action: 'save',
          path: file.path,
          content: file.content,
          previous: file.savedContent
        })
        if (generation.current === token)
          setState((state) =>
            state.file?.id === file.id
              ? { ...state, saving: false, file: { ...state.file, savedContent: file.content } }
              : state
          )
      } catch (error) {
        if (generation.current === token)
          setState((state) => ({
            ...state,
            saving: false,
            saveError: error instanceof Error ? error.message : 'Cannot save this file'
          }))
      }
    },
    open: async (path: string): Promise<void> => {
      if (!key || !source || !computer || current.saving || path === file?.path || !mayClose())
        return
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
        const result = await api<{ path: string; content: string }>(
          turtleFileURL(computer.id, source.worldId, source.dimension, 'file'),
          'POST',
          { path }
        )
        if (generation.current === token)
          setState({
            key,
            loading: false,
            file: {
              ...result,
              id: token,
              savedContent: result.content,
              editable: !!computer.file_edit && !isProtectedTurtlePath(result.path)
            }
          })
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
