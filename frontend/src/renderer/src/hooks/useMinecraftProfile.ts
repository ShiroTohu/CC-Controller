import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../lib/api'

export type MinecraftProfile = {
  uuid: string | null
  username: string | null
  show_hat: boolean
  has_skin: boolean
  skin_version: string | null
  updated_at: number | null
}
const EMPTY_PROFILE: MinecraftProfile = {
  uuid: null,
  username: null,
  show_hat: true,
  has_skin: false,
  skin_version: null,
  updated_at: null
}

export function useMinecraftProfile(accountId?: number): {
  profile: MinecraftProfile
  loading: boolean
  busy: boolean
  error: string
  reload: () => void
  update: (identity: string) => Promise<boolean>
  setHat: (show: boolean) => Promise<boolean>
  reset: () => Promise<boolean>
} {
  const [profile, setProfile] = useState(EMPTY_PROFILE)
  const [loading, setLoading] = useState(!!accountId)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const mounted = useRef(false)
  const sequence = useRef(0)
  const running = useRef(false)
  const reload = useCallback((): void => {
    if (!accountId || running.current) return
    const request = ++sequence.current
    setLoading(true)
    setError('')
    void api<MinecraftProfile>('/auth/minecraft-profile')
      .then((result) => {
        if (mounted.current && request === sequence.current) setProfile(result)
      })
      .catch((reason) => {
        if (mounted.current && request === sequence.current)
          setError(reason instanceof Error ? reason.message : 'Could not load Minecraft profile')
      })
      .finally(() => {
        if (mounted.current && request === sequence.current) setLoading(false)
      })
  }, [accountId])
  useEffect(() => {
    mounted.current = true
    reload()
    const updated = (event: Event): void => {
      const detail = (event as CustomEvent<{ accountId: number; profile: MinecraftProfile }>).detail
      if (detail?.accountId !== accountId || running.current) return
      sequence.current++
      setProfile(detail.profile)
      setLoading(false)
      setError('')
    }
    window.addEventListener('cc-minecraft-profile-updated', updated)
    const requests = sequence
    return () => {
      mounted.current = false
      window.removeEventListener('cc-minecraft-profile-updated', updated)
      requests.current++
    }
  }, [reload, accountId])
  const mutate = async (method: string, body?: unknown): Promise<boolean> => {
    if (!accountId || running.current || loading || !mounted.current) return false
    running.current = true
    setBusy(true)
    setError('')
    const request = ++sequence.current
    try {
      const result = await api<MinecraftProfile>('/auth/minecraft-profile', method, body)
      window.dispatchEvent(
        new CustomEvent('cc-minecraft-profile-updated', { detail: { accountId, profile: result } })
      )
      if (!mounted.current || request !== sequence.current) return false
      setProfile(result)
      return true
    } catch (reason) {
      if (mounted.current && request === sequence.current)
        setError(reason instanceof Error ? reason.message : 'Could not update Minecraft profile')
      return false
    } finally {
      running.current = false
      if (mounted.current && request === sequence.current) setBusy(false)
    }
  }
  return {
    profile,
    loading,
    busy,
    error,
    reload,
    update: (identity) => mutate('PUT', { identity }),
    setHat: (show) => mutate('PATCH', { show_hat: show }),
    reset: () => mutate('DELETE')
  }
}
