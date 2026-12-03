import { useCallback, useState } from 'react'
import type { BlockData } from '../components/BlockData'
import {
  applyMineBrush,
  cubeBoundsError,
  cubePolicyError,
  emptyMineSelection,
  MINE_LIMITS,
  newMineCuboid,
  validBlockId
} from '../lib/mineSelection'
import type { MineBrush, MineCuboid, MinePoint, MineSelection } from '../lib/mineSelection'

interface MiningDraftState {
  selection: MineSelection
  editor?: { cube: MineCuboid; index: number | null }
  brush: MineBrush
  error: string
}

export function useMiningDraft(): MiningDraftState & {
  setBrush: (brush: MineBrush) => void
  setSelection: (selection: MineSelection) => void
  openCube: (anchor: MinePoint) => void
  editCube: (index: number) => void
  changeCube: (cube: MineCuboid) => void
  closeEditor: () => void
  saveCube: () => void
  pick: (block: BlockData) => void
} {
  const [draft, setDraft] = useState<MiningDraftState>({
    selection: emptyMineSelection,
    brush: 'paint',
    error: ''
  })
  const setBrush = (brush: MineBrush): void => {
    setDraft((current) => ({ ...current, brush, error: '' }))
  }
  const setSelection = (selection: MineSelection): void => {
    setDraft((current) => ({ ...current, selection, error: '' }))
  }
  const openCube = (anchor: MinePoint): void => {
    setDraft((current) =>
      current.editor || current.selection.cuboids.length >= MINE_LIMITS.cubes
        ? current
        : { ...current, editor: { cube: newMineCuboid(anchor), index: null }, error: '' }
    )
  }
  const editCube = (index: number): void => {
    setDraft((current) => ({
      ...current,
      editor: { cube: current.selection.cuboids[index], index },
      error: ''
    }))
  }
  const changeCube = (cube: MineCuboid): void => {
    setDraft((current) =>
      current.editor ? { ...current, editor: { ...current.editor, cube } } : current
    )
  }
  const closeEditor = (): void => {
    setDraft((current) => ({
      ...current,
      editor: undefined,
      brush: current.brush === 'eyedropper' ? 'paint' : current.brush,
      error: ''
    }))
  }
  const saveCube = (): void => {
    setDraft((current) => {
      if (!current.editor) return current
      const { cube, index } = current.editor
      const error = cubeBoundsError(cube) || cubePolicyError(cube)
      if (error) return { ...current, error }
      const cuboids = [...current.selection.cuboids]
      if (index === null) cuboids.push(cube)
      else cuboids[index] = cube
      return {
        ...current,
        selection: { ...current.selection, cuboids },
        editor: undefined,
        brush: current.brush === 'eyedropper' ? 'paint' : current.brush,
        error: ''
      }
    })
  }
  const pick = useCallback((block: BlockData): void => {
    setDraft((current) => {
      if (current.brush !== 'eyedropper') {
        return { ...current, ...applyMineBrush(current.selection, current.brush, block) }
      }
      if (!current.editor || !validBlockId(block.name)) return current
      const types = new Set(current.editor.cube.block_types ?? [])
      types.add(block.name)
      return {
        ...current,
        editor: { ...current.editor, cube: { ...current.editor.cube, block_types: [...types] } },
        brush: 'paint',
        error: ''
      }
    })
  }, [])
  return {
    ...draft,
    setBrush,
    setSelection,
    openCube,
    editCube,
    changeCube,
    closeEditor,
    saveCube,
    pick
  }
}
