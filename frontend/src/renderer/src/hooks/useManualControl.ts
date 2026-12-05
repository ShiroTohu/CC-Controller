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
const moves: ManualMove[] = ['forward', 'back', 'turnLeft', 'turnRight', 'up', 'down']
const manualHelp = (): string =>
  moves.map((move) => `${bindingLabel(getBinding(`manual.${move}`))} ${move}`).join(' · ') +
  ' · Escape exits'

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
} {
  const [phase, setPhase] = useState<'off' | 'stopping' | 'active'>('off')
  const keybinds = useKeybinds()
  const [message, setMessage] = useState('')
  const latest = useRef({ computer, available, scope, enabled, contextKey })
  latest.current = { computer, available, scope, enabled, contextKey }
  const run = useRef<{
    id: number
    scope: string
    contextKey: string
    generation: number
    token?: string
    busy: boolean
    release: boolean
    endpoint: string
  } | null>(null)
  const generation = useRef(0)
  const held = useRef(new Map<string, ManualMove>())
  const release = useCallback(async (): Promise<void> => {
    const current = run.current
    if (!current || current.busy || !current.token) return
    current.busy = true
    try {
      await api(current.endpoint, 'POST', { action: 'end', session_id: current.token })
    } catch {
      /* Device lease expires without movement if release cannot be delivered. */
    }
    if (run.current === current) run.current = null
  }, [])
  const exit = useCallback((): void => {
    held.current.clear()
    generation.current++
    setPhase('off')
    setMessage('')
    if (run.current) {
      run.current.release = true
      void release()
    }
  }, [release])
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
    const current = {
      id: state.computer.id,
      scope: state.scope,
      contextKey,
      generation: ++generation.current,
      busy: true,
      release: false,
      endpoint: `/computers/${state.computer.id}/manual?${state.scope}`,
      token: undefined as string | undefined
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
        current.busy = false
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
        const canvas = document.querySelector<HTMLCanvasElement>('.world-viewport canvas')
        if (canvas) {
          canvas.tabIndex = 0
          canvas.focus({ preventScroll: true })
        }
      } catch (error) {
        current.busy = false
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

  const step = useCallback(
    async (action: ManualMove | 'inspect'): Promise<Result> => {
      const current = run.current
      if (!current?.token || current.busy || current.release)
        throw new Error('Route control is no longer available.')
      current.busy = true
      try {
        const result = await api<Result>(current.endpoint, 'POST', {
          action,
          session_id: current.token
        })
        if (result.status !== 'ok' && result.status !== 'blocked')
          throw new Error(result.detail || 'Route stopped.')
        if (current.release) throw new Error('Route stopped.')
        return result
      } finally {
        current.busy = false
        if (current.release) void release()
      }
    },
    [release]
  )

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
      held.current.clear()
      generation.current++
      if (run.current) {
        run.current.release = true
        void release()
      }
    },
    [release]
  )
  useEffect(() => {
    if (phase !== 'active') return
    let alive = true,
      lastPing = performance.now(),
      lastMovement = -Infinity
    let movementTimer: number | undefined
    const cancelScheduled = (): void => {
      if (movementTimer !== undefined) window.clearTimeout(movementTimer)
      movementTimer = undefined
    }
    const scheduleMovement = (): void => {
      cancelScheduled()
      if (!alive || !held.current.size) return
      // Cap fast-tick servers at the existing 600 actions/minute device budget.
      const delay = Math.max(0, 100 - (performance.now() - lastMovement))
      movementTimer = window.setTimeout(() => {
        movementTimer = undefined
        void tick()
      }, delay)
    }
    const blockedByUI = (): boolean =>
      Boolean(
        document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]') ||
          document.activeElement?.closest(
            'input, textarea, select, button, [contenteditable="true"]'
          )
      )
    const down = (event: KeyboardEvent): void => {
      if (!keyboard) return
      if (event.key === 'Escape') {
        event.preventDefault()
        held.current.clear()
        exit()
        return
      }
      const movement = moves.find((move) => matchesKeybind(`manual.${move}`, event))
      if (!movement || event.isComposing || blockedByUI()) {
        held.current.clear()
        return
      }
      event.preventDefault()
      event.stopImmediatePropagation()
      if (event.repeat) return
      held.current.set(event.code, movement)
      cancelScheduled()
      void tick()
    }
    const up = (event: KeyboardEvent): void => {
      if (held.current.has(event.code) || modifierCode(event.code)) {
        event.preventDefault()
        if (modifierCode(event.code)) held.current.clear()
        else held.current.delete(event.code)
        cancelScheduled()
        if (held.current.size) void tick()
      }
    }
    const clear = (): void => {
      held.current.clear()
      cancelScheduled()
    }
    const tick = async (): Promise<void> => {
      const current = run.current
      if (!alive || !current || current.release || current.busy || !current.token) return
      if (document.hidden || blockedByUI()) held.current.clear()
      const movement = [...held.current.values()].at(-1)
      if (!movement && performance.now() - lastPing < 4000) return
      if (movement && performance.now() - lastMovement < 100) {
        scheduleMovement()
        return
      }
      cancelScheduled()
      current.busy = true
      if (movement) lastMovement = performance.now()
      try {
        const result = await api<Result>(current.endpoint, 'POST', {
          action: movement || 'ping',
          session_id: current.token
        })
        lastPing = performance.now()
        if (result.status === 'blocked') {
          held.current.clear()
          if (alive)
            setMessage(result.detail || 'Movement blocked; release and try another direction.')
        } else if (alive && movement) setMessage(manualHelp())
      } catch (error) {
        held.current.clear()
        if (alive) {
          exit()
          setMessage(error instanceof Error ? error.message : 'Manual action unconfirmed.')
        }
      } finally {
        current.busy = false
        if (current.release) void release()
        else if (alive) scheduleMovement()
      }
    }
    // Idle lease maintenance only; movement is keydown/acknowledgement driven.
    const timer = window.setInterval(() => {
      if (keyboard) void tick()
    }, 1000)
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
  }, [phase, exit, release, keybinds, keyboard])
  return { phase, message, controlledId: run.current?.id, enter, exit, finish, step }
}
