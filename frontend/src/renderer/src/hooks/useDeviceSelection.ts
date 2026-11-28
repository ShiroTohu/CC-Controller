import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ComputerData } from '../lib/worldState'
import { selectDeviceIds } from '../lib/deviceSelection'
import type { SelectionModifiers } from '../lib/deviceSelection'

export function useDeviceSelection(computers: ComputerData[]): {
  ids: number[]
  singleId: number | null
  selectOne: (id: number | null) => void
  selectMany: (ids: number[]) => void
  selectFromMap: (id: number, modifiers?: SelectionModifiers) => void
} {
  const [selection, setSelection] = useState<number[]>([])
  const key = computers
    .map((row) => row.id)
    .sort((a, b) => a - b)
    .join(',')
  const valid = useMemo(() => new Set(key ? key.split(',').map(Number) : []), [key])
  const selectionKey = selection.join(',')
  useEffect(() => {
    setSelection((current) =>
      current.every((id) => valid.has(id)) ? current : current.filter((id) => valid.has(id))
    )
  }, [valid, selectionKey])
  const selectMany = useCallback((ids: number[]): void => {
    setSelection([...new Set(ids)])
  }, [])
  const ids = selection.filter((id) => valid.has(id))
  return {
    ids,
    singleId: ids.length === 1 ? ids[0] : null,
    selectOne: (id) => selectMany(id === null ? [] : [id]),
    selectMany,
    selectFromMap: (id, modifiers) => {
      if (valid.has(id))
        setSelection((current) =>
          selectDeviceIds(
            current.filter((value) => valid.has(value)),
            id,
            modifiers
          )
        )
    }
  }
}
