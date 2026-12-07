import { useLayoutEffect, useRef, useState } from 'react'
import type { BlockData } from '../components/BlockData'
import type { ComputerData } from '../lib/worldState'
import type { MinePoint } from '../lib/mineSelection'
import { validMinePoint } from '../lib/mineSelection'
import { immediateMineRequest } from '../lib/turtleMining'
import type { useMiningJobs } from './useMiningJobs'

export interface TurtleMiningWorkflow {
  point: MinePoint | undefined
  setPoint: (point: MinePoint | undefined) => void
  error: string
  picking: boolean
  setPicking: (picking: boolean) => void
  menu: { block: BlockData; x: number; y: number } | undefined
  setMenu: (menu: { block: BlockData; x: number; y: number } | undefined) => void
  message: string
  mine: (block: BlockData) => Promise<void>
  pick: (block: BlockData) => void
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
  const [menu, setMenu] = useState<{ block: BlockData; x: number; y: number }>()
  const [message, setMessage] = useState('')
  useLayoutEffect(() => {
    current.current = key
    setPicking(false)
    setMenu(undefined)
    setMessage('')
    return () => {
      current.current = ''
    }
  }, [key])
  const point = deposits[key]
  const error =
    point && !validMinePoint(point) ? 'Enter valid integer deposit X, Y and Z coordinates.' : ''
  const setPoint = (point: MinePoint | undefined): void =>
    setDeposits((previous) => ({ ...previous, [key]: point }))
  const mine = async (block: BlockData): Promise<void> => {
    setMenu(undefined)
    if (!turtle || error) return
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
    setPoint,
    error,
    picking,
    setPicking,
    menu,
    setMenu,
    message,
    mine,
    pick: (block: BlockData): void => {
      setPoint({ x: block.x, y: block.y, z: block.z })
      setPicking(false)
      setMessage('Deposit point selected. The container will be verified before unloading.')
    }
  }
}
