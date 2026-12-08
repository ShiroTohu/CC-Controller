import { useLayoutEffect, useRef, useState } from 'react'
import type { BlockData } from '../components/BlockData'
import { api } from '../lib/api'
import { blockIndex, indexedBlock } from '../lib/blockStore'
import type { BlockSource } from '../lib/blockStore'
import { buildKey, validBuildPoint } from '../lib/buildPlan'
import type { MinePoint } from '../lib/mineSelection'
import type { ComputerData } from '../lib/worldState'

export type QuickBlockTool = 'mine' | 'build'

export interface QuickBlockTarget {
  block: BlockData
  adjacent: MinePoint | null
  x: number
  y: number
  canvas: HTMLCanvasElement
  buildOnly?: boolean
}

interface QuickBuildOptions {
  enabled: boolean
  context: string
  scope: string
  turtle?: ComputerData
  live: boolean
  canControl: boolean
  blocks: BlockSource
  building: {
    materials: readonly string[]
    jobs: readonly { computer_id: number | null; status: string }[]
    pending: boolean
  }
}

type BuildRequest = {
  controller: AbortController
  pending: boolean
  retry?: { key: string; id: string }
}

export interface QuickBuild {
  target?: QuickBlockTarget
  materials: ReadonlyMap<string, number>
  disabledReason: string
  status?: { message: string; failed: boolean }
  open: (target: QuickBlockTarget) => void
  close: () => void
  dismissStatus: () => void
  place: (material: string) => Promise<void>
}

export function useQuickBuild({
  enabled,
  context,
  scope,
  turtle,
  live,
  canControl,
  blocks,
  building
}: QuickBuildOptions): QuickBuild {
  const [target, setTarget] = useState<QuickBlockTarget>()
  const [pending, setPending] = useState(false)
  const [status, setStatus] = useState<{ message: string; failed: boolean }>()
  const request = useRef<BuildRequest>(null)
  const turtleId = turtle?.id
  const selection = useRef<object>(null)

  useLayoutEffect(() => {
    const controller = new AbortController()
    request.current = { controller, pending: false }
    setPending(false)
    return () => {
      controller.abort()
      request.current = null
    }
  }, [context, scope])
  useLayoutEffect(() => {
    selection.current = {}
    setTarget(undefined)
    setStatus(undefined)
  }, [context, enabled, scope, turtleId])

  const materials = new Map<string, number>()
  if (target) {
    const supported = new Set(building.materials)
    for (const { name, count } of Object.values(turtle?.inventory ?? {})) {
      if (count > 0 && supported.has(name)) materials.set(name, (materials.get(name) ?? 0) + count)
    }
  }

  const point = target?.adjacent
  const unavailable = (): string => {
    if (!scope || !live || !turtle?.online) return 'Build needs an online turtle and a live world.'
    if (!canControl) return 'You do not have permission to control this turtle.'
    if (!turtle.build_control) return 'Update the connected turtle controller to enable Build.'
    if (!validBuildPoint(turtle)) return 'Build needs a valid turtle position.'
    if (!point) return 'There is no valid placement cell on this face.'
    if (pending || building.pending) return 'A Build request is already in progress.'
    if (
      building.jobs.some(
        (job) => job.computer_id === turtle.id && !['completed', 'cancelled'].includes(job.status)
      )
    )
      return 'This turtle already has an unfinished Build.'
    if (buildKey(point) === buildKey(turtle) || indexedBlock(blockIndex(blocks), point))
      return 'The placement cell is occupied.'
    if (!materials.size) return 'This turtle has no supported Build materials in its inventory.'
    return ''
  }
  const disabledReason = target ? unavailable() : ''

  const place = async (material: string): Promise<void> => {
    const active = request.current
    if (
      !enabled ||
      !active ||
      active.pending ||
      !turtle ||
      !point ||
      disabledReason ||
      !materials.has(material)
    )
      return

    const origin = selection.current
    const key = `${turtle.id}:${buildKey(point)}:${material}`
    const requestId =
      active.retry?.key === key ? active.retry.id : crypto.randomUUID().replaceAll('-', '')
    active.retry = { key, id: requestId }
    active.pending = true
    setPending(true)
    setStatus({ message: `Submitting Build for turtle #${turtle.id}…`, failed: false })
    setTarget(undefined)
    const { signal } = active.controller
    try {
      const job = await api<{ id: number }>(
        `/building/jobs?${scope}`,
        'POST',
        {
          computer_id: turtle.id,
          expected_home: { x: turtle.x, y: turtle.y, z: turtle.z },
          request_id: requestId,
          blocks: [{ ...point, block_type: material }]
        },
        undefined,
        signal
      )
      active.retry = undefined
      if (!signal.aborted && selection.current === origin)
        setStatus({
          message: `Build job #${job.id} submitted for turtle #${turtle.id}.`,
          failed: false
        })
    } catch (error) {
      if (!signal.aborted && selection.current === origin)
        setStatus({
          message: error instanceof Error ? error.message : 'Build could not start.',
          failed: true
        })
    } finally {
      if (!signal.aborted) {
        active.pending = false
        setPending(false)
      }
    }
  }

  return {
    target: enabled ? target : undefined,
    materials,
    disabledReason,
    status: enabled ? status : undefined,
    open: (next: QuickBlockTarget): void => {
      if (!enabled || !turtle) return
      setTarget(next)
      if (!pending) setStatus(undefined)
    },
    close: (): void => setTarget(undefined),
    dismissStatus: (): void => setStatus(undefined),
    place
  }
}
