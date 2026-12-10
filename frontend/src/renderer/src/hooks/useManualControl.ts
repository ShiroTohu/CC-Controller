import { useCallback, useEffect, useRef, useState } from 'react'
import type { ComputerData } from '../lib/worldState'
import { api } from '../lib/api'
import { bindingLabel, getBinding, matchesKeybind, modifierCode } from '../lib/keybinds'
import { useKeybinds } from './useKeybinds'

export type ManualMove = 'forward' | 'back' | 'turnLeft' | 'turnRight' | 'up' | 'down'
type Result = {
  status: 'ready' | 'ok' | 'blocked' | 'released'
  session_id: string
  detail?: string
  position?: ComputerData
  observations?: { x: number; y: number; z: number; name: string }[]
}
type ManualSession = {
  id: number
  scope: string
  contextKey: string
  generation: number
  token?: string
  action?: Promise<Result>
  scanning?: boolean
  release: boolean
  endpoint: string
}
const moves: ManualMove[] = ['forward', 'back', 'turnLeft', 'turnRight', 'up', 'down']
const MOVEMENT_INTERVAL_MS = 100 // 600 actions/minute device budget
const manualHelp = (): string =>
  moves.map((move) => `${bindingLabel(getBinding(`manual.${move}`))} ${move}`).join(' · ') +
  ' · Escape exits'

function focusViewport(): void {
  const canvas = document.querySelector<HTMLCanvasElement>('.world-viewport canvas')
  if (!canvas) return
  canvas.tabIndex = 0
  canvas.focus({ preventScroll: true })
}

/** One acknowledged action at a time. Key repeats never create a network queue. */
export function useManualControl({
  computer,
  available,
  scope,
  enabled,
  contextKey = scope,
  keyboard = true
}: {
  computer?: ComputerData
  available: boolean
  scope: string
  enabled: boolean
  contextKey?: string
  keyboard?: boolean
}): {
  phase: 'off' | 'stopping' | 'active'
  message: string
  controlledId?: number
  enter: () => void
  exit: () => void
  finish: () => Promise<void>
  step: (action: ManualMove | 'inspect') => Promise<Result>
  scan: () => Promise<{ radius: number }>
} {
  const [phase, setPhase] = useState<'off' | 'stopping' | 'active'>('off')
  const keybinds = useKeybinds()
  const [message, setMessage] = useState('')
  const latest = useRef({ computer, available, scope, enabled, contextKey })
  latest.current = { computer, available, scope, enabled, contextKey }
  const run = useRef<ManualSession | null>(null)
  const generation = useRef(0)
  const held = useRef(new Map<string, ManualMove>())
  const pendingMove = useRef<ManualMove | undefined>(undefined)
  const clearInput = useCallback((): void => {
    held.current.clear()
    pendingMove.current = undefined
  }, [])
  const release = useCallback(async (): Promise<void> => {
    const current = run.current
    if (!current?.token || current.action || current.scanning) return
    const token = current.token
    current.token = undefined
    try {
      await api(current.endpoint, 'POST', { action: 'end', session_id: token })
    } catch {
      /* Device lease expires without movement if release cannot be delivered. */
    }
    if (run.current === current) run.current = null
  }, [])
  const exit = useCallback((): void => {
    clearInput()
    generation.current++
    setPhase('off')
    setMessage('')
    if (run.current) {
      run.current.release = true
      void release()
    }
  }, [clearInput, release])
  const finish = useCallback(async (): Promise<void> => {
    exit()
    const deadline = Date.now() + 10000
    while (run.current) {
      if (Date.now() > deadline)
        throw new Error('Waiting for route control to release; try again once the turtle is idle.')
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
  }, [exit])
  const enter = useCallback((): void => {
    const state = latest.current
    if (!state.computer || !state.available || !state.enabled || run.current) return
    const current: ManualSession = {
      id: state.computer.id,
      scope: state.scope,
      contextKey,
      generation: ++generation.current,
      release: false,
      endpoint: `/computers/${state.computer.id}/manual?${state.scope}`
    }
    run.current = current
    setPhase('stopping')
    setMessage('Pausing program; waiting for the current action to finish…')
    void (async (): Promise<void> => {
      try {
        await api<{ status: string }>(`/computers/${current.id}/program?${current.scope}`, 'POST', {
          program: 'explorer',
          action: 'pause'
        })
        const deadline = Date.now() + 30000
        while (latest.current.computer?.program_status !== 'idle') {
          if (
            current.release ||
            !latest.current.available ||
            !latest.current.enabled ||
            latest.current.contextKey !== current.contextKey ||
            Date.now() > deadline
          )
            throw new Error('Manual control cancelled or turtle did not become idle.')
          await new Promise((resolve) => setTimeout(resolve, 100))
        }
        if (
          current.release ||
          latest.current.computer?.id !== current.id ||
          !latest.current.available ||
          !latest.current.enabled ||
          latest.current.contextKey !== current.contextKey
        )
          throw new Error('Manual control cancelled.')
        const result = await api<Result>(current.endpoint, 'POST', { action: 'begin' })
        current.token = result.session_id
        if (
          current.release ||
          current.generation !== generation.current ||
          !latest.current.enabled ||
          !latest.current.available ||
          latest.current.contextKey !== current.contextKey
        ) {
          current.release = true
          void release()
          return
        }
        setPhase('active')
        setMessage(manualHelp())
        focusViewport()
      } catch (error) {
        if (current.token) {
          current.release = true
          void release()
        } else if (run.current === current) run.current = null
        if (current.generation === generation.current) {
          setMessage(error instanceof Error ? error.message : 'Cannot enter manual control.')
          setPhase('off')
        }
      }
    })()
  }, [release, contextKey])

  const sendAction = useCallback(
    async (
      current: ManualSession,
      token: string,
      action: ManualMove | 'inspect' | 'ping'
    ): Promise<Result> => {
      current.action = api<Result>(current.endpoint, 'POST', { action, session_id: token }).then(
        (result) => {
          if (result.status !== 'ok' && result.status !== 'blocked')
            throw new Error(result.detail || 'Manual action was rejected.')
          return result
        }
      )
      try {
        return await current.action
      } finally {
        current.action = undefined
        if (current.release) void release()
      }
    },
    [release]
  )

  const step = useCallback(
    async (action: ManualMove | 'inspect'): Promise<Result> => {
      const current = run.current
      if (!current?.token || current.action || current.scanning || current.release)
        throw new Error('Route control is no longer available.')
      const result = await sendAction(current, current.token, action)
      if (current.release) throw new Error('Route stopped.')
      return result
    },
    [sendAction]
  )

  const scan = useCallback(async (): Promise<{ radius: number }> => {
    const current = run.current
    if (!current?.token || current.scanning || current.release)
      throw new Error('Manual control is no longer available.')
    const token = current.token
    current.scanning = true
    clearInput()
    focusViewport()
    try {
      await current.action
      const state = latest.current
      if (
        current.release ||
        !state.available ||
        !state.enabled ||
        state.computer?.id !== current.id ||
        state.scope !== current.scope ||
        state.contextKey !== current.contextKey
      )
        throw new Error('Manual control ended before scanning.')
      return await api<{ radius: number }>(
        `/computers/${current.id}/geo-scan?${current.scope}`,
        'POST',
        { session_id: token }
      )
    } finally {
      current.scanning = false
      if (current.release) void release()
    }
  }, [clearInput, release])

  useEffect(() => {
    if (
      !available ||
      !enabled ||
      (run.current &&
        (run.current.id !== computer?.id ||
          run.current.scope !== scope ||
          run.current.contextKey !== contextKey))
    )
      exit()
  }, [available, enabled, computer?.id, scope, contextKey, exit])
  useEffect(
    () => () => {
      clearInput()
      generation.current++
      if (run.current) {
        run.current.release = true
        void release()
      }
    },
    [clearInput, release]
  )
  useEffect(() => {
    if (phase !== 'active' || !keyboard) return
    let alive = true,
      lastPing = performance.now(),
      lastMovement = -Infinity
    let movementTimer: number | undefined
    const cancelScheduled = (): void => {
      if (movementTimer !== undefined) window.clearTimeout(movementTimer)
      movementTimer = undefined
    }
    const clear = (): void => {
      clearInput()
      cancelScheduled()
    }
    const blockedByUI = (): boolean =>
      Boolean(
        document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]') ||
          document.activeElement?.closest(
            'input, textarea, select, button, [contenteditable="true"]'
          )
      )
    const down = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault()
        exit()
        return
      }
      if (event.isComposing || document.hidden || blockedByUI()) {
        clear()
        return
      }
      const movement = moves.find((move) => matchesKeybind(`manual.${move}`, event))
      if (!movement) {
        if (modifierCode(event.code)) clear()
        return
      }
      event.preventDefault()
      event.stopImmediatePropagation()
      if (event.repeat || run.current?.scanning) return
      held.current.set(event.code, movement)
      // Retain the latest real press until it can be sent, even after keyup.
      pendingMove.current = movement
      void tick()
    }
    const up = (event: KeyboardEvent): void => {
      if (held.current.delete(event.code)) event.preventDefault()
      if (modifierCode(event.code)) held.current.clear()
      if (!pendingMove.current && !held.current.size) cancelScheduled()
    }
    const tick = async (): Promise<void> => {
      const current = run.current
      if (!alive || !current?.token || current.release || current.action || current.scanning) return
      if (document.hidden || blockedByUI()) clear()
      const movement = pendingMove.current ?? [...held.current.values()].at(-1)
      const now = performance.now()
      if (!movement && now - lastPing < 4000) return
      const delay = MOVEMENT_INTERVAL_MS - (now - lastMovement)
      if (movement && delay > 0) {
        movementTimer ??= window.setTimeout(() => {
          movementTimer = undefined
          void tick()
        }, Math.ceil(delay))
        return
      }
      cancelScheduled()
      pendingMove.current = undefined
      if (movement) lastMovement = now
      try {
        const result = await sendAction(current, current.token, movement ?? 'ping')
        if (!alive || current.release) return
        lastPing = performance.now()
        if (result.status === 'blocked') {
          clear()
          setMessage(result.detail || 'Movement blocked; release and try another direction.')
        } else if (movement) setMessage(manualHelp())
      } catch (error) {
        if (alive && !current.release) {
          exit()
          setMessage(error instanceof Error ? error.message : 'Manual action unconfirmed.')
        }
        return
      }
      if (pendingMove.current || held.current.size) void tick()
    }
    // Idle lease maintenance only; movement is keydown/acknowledgement driven.
    const timer = window.setInterval(() => void tick(), 1000)
    window.addEventListener('keydown', down, true)
    window.addEventListener('keyup', up, true)
    window.addEventListener('blur', clear)
    window.addEventListener('pointerdown', clear, true)
    document.addEventListener('visibilitychange', clear)
    window.addEventListener('focusin', clear)
    return () => {
      alive = false
      clear()
      clearInterval(timer)
      window.removeEventListener('keydown', down, true)
      window.removeEventListener('keyup', up, true)
      window.removeEventListener('blur', clear)
      window.removeEventListener('pointerdown', clear, true)
      document.removeEventListener('visibilitychange', clear)
      window.removeEventListener('focusin', clear)
    }
  }, [phase, exit, sendAction, clearInput, keybinds, keyboard])
  return { phase, message, controlledId: run.current?.id, enter, exit, finish, step, scan }
}
