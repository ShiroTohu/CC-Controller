import { useLayoutEffect, useRef, useState } from 'react'
import type { BlockData } from '../components/BlockData'
import type { ComputerData } from '../lib/worldState'
import type { MinePoint } from '../lib/mineSelection'
import { validMinePoint } from '../lib/mineSelection'
import { immediateMineRequest } from '../lib/turtleMining'
import type { useMiningJobs } from './useMiningJobs'

export type MiningDepositMarker = {
  point?: MinePoint
  selected: boolean
  picking: boolean
  setPicking: (picking: boolean) => void
  select: (selected: boolean) => void
  place: (point: MinePoint) => void
  move: (point: MinePoint) => void
}

export interface TurtleMiningWorkflow {
  point: MinePoint | undefined
  getPoint: (turtleId: number) => MinePoint | undefined
  setPoint: (point: MinePoint | undefined) => void
  error: string
  mineUnavailable: string
  picking: boolean
  setPicking: (picking: boolean) => void
  menu: { block: BlockData; x: number; y: number } | undefined
  setMenu: (menu: { block: BlockData; x: number; y: number } | undefined) => void
  message: string
  mine: (block: BlockData) => Promise<void>
  depositMarker?: MiningDepositMarker
}

export function useTurtleMiningWorkflow(
  scope: string,
  turtle: ComputerData | undefined,
  service: ReturnType<typeof useMiningJobs>,
  onStarted: (id: number) => void
): TurtleMiningWorkflow {
  const key = `${scope}:${turtle?.id ?? ''}`
  const current = useRef(key)
  current.current = key
  const [deposits, setDeposits] = useState<Record<string, MinePoint | undefined>>({})
  const [picking, setPicking] = useState(false)
  const [selectedMarkerKey, setSelectedMarkerKey] = useState<string>()
  const [menu, setMenu] = useState<{ block: BlockData; x: number; y: number }>()
  const [message, setMessage] = useState('')
  useLayoutEffect(() => {
    current.current = key
    setPicking(false)
    setSelectedMarkerKey(undefined)
    setMenu(undefined)
    setMessage('')
    return () => {
      current.current = ''
    }
  }, [key])
  const point = deposits[key]
  const error =
    point && !validMinePoint(point) ? 'Enter valid integer deposit X, Y and Z coordinates.' : ''
  const equipped = turtle?.equipped
  const hasPickaxe =
    equipped?.left === 'minecraft:diamond_pickaxe' || equipped?.right === 'minecraft:diamond_pickaxe'
  const mineUnavailable = !hasPickaxe ? 'Equip a diamond pickaxe on the selected turtle to mine.' : error
  const setPoint = (point: MinePoint | undefined): void => {
    setDeposits((previous) => ({ ...previous, [key]: point }))
    if (!point) setSelectedMarkerKey(undefined)
    setPicking(false)
  }
  const updateMarker = (point: MinePoint, message: string): void => {
    if (!validMinePoint(point)) return
    setPoint(point)
    setSelectedMarkerKey(key)
    setMessage(message)
  }
  const mine = async (block: BlockData): Promise<void> => {
    setMenu(undefined)
    if (!turtle || mineUnavailable) return
    const origin = key
    try {
      const result = await service.start(immediateMineRequest(turtle, block, point), {
        isCurrent: () => current.current === origin
      })
      if (result && current.current === origin) {
        setMessage(`Mining job #${result.job.id} started for turtle #${turtle.id}.`)
        onStarted(result.job.id)
      }
    } catch (failure) {
      if (current.current === origin)
        setMessage(failure instanceof Error ? failure.message : 'Mine could not start.')
    }
  }
  return {
    point,
    getPoint: (turtleId) => deposits[`${scope}:${turtleId}`],
    setPoint,
    error,
    mineUnavailable,
    picking,
    setPicking,
    menu,
    setMenu,
    message,
    mine,
    depositMarker: turtle && {
      point: error ? undefined : point,
      selected: !!point && !error && selectedMarkerKey === key,
      picking,
      setPicking,
      select: (selected) => setSelectedMarkerKey(selected ? key : undefined),
      place: (point) =>
        updateMarker(
          point,
          'Deposit point selected. The container will be verified before unloading.'
        ),
      move: (point) => updateMarker(point, 'Deposit point moved for new jobs.')
    }
  }
}
