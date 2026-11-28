import { useEffect, useRef, useState } from 'react'

/** Keep duplicate submissions and late responses out of unmounted auth forms. */
export function useAuthRequest(): {
  active: () => boolean
  run: (operation: () => Promise<void>, success?: string) => Promise<void>
  pending: boolean
  error: string
  message: string
} {
  const mounted = useRef(false)
  const running = useRef(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const active = (): boolean => mounted.current
  const run = async (operation: () => Promise<void>, success = ''): Promise<void> => {
    if (running.current || !mounted.current) return
    running.current = true
    setPending(true)
    setError('')
    setMessage('')
    try {
      await operation()
      if (mounted.current) setMessage(success)
    } catch (reason) {
      if (mounted.current) setError(reason instanceof Error ? reason.message : 'Request failed')
    } finally {
      running.current = false
      if (mounted.current) setPending(false)
    }
  }
  return { active, run, pending, error, message }
}
