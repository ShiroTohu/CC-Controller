import { useMemo, useState } from 'react'
import type { BlockData } from './BlockData'
import { blockCoordinates } from './blockEditorProperties'
import { blockIndex, indexedBlock, worldBlocks } from '../lib/blockStore'
import type { BlockSource } from '../lib/blockStore'

const PAGE_SIZE = 40

/** Bounded DOM even when a type occurs hundreds of thousands of times. */
export function BlockOccurrences({
  name,
  blocks,
  selectedBlock,
  onSelect
}: {
  name: string
  blocks: BlockSource
  selectedBlock?: BlockData | null
  onSelect: (block: BlockData) => void
}): React.JSX.Element {
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(0)
  const rows = useMemo(() => {
    const matches: Pick<BlockData, 'x' | 'y' | 'z'>[] = []
    const coordinateQuery = query.replace(/\s/g, '')
    for (const block of worldBlocks(blocks)) {
      if (block.name === name && blockCoordinates(block).includes(coordinateQuery)) {
        matches.push({ x: block.x, y: block.y, z: block.z })
      }
    }
    return matches.sort((a, b) => a.x - b.x || a.y - b.y || a.z - b.z)
  }, [blocks, name, query])
  const lastPage = Math.max(0, Math.ceil(rows.length / PAGE_SIZE) - 1)
  const currentPage = Math.min(page, lastPage)
  return (
    <div className="block-occurrences" aria-label={`${name} occurrences`}>
      <input
        type="search"
        aria-label={`Search ${name} coordinates`}
        placeholder="Search x,y,z…"
        maxLength={80}
        value={query}
        onChange={(event) => {
          setQuery(event.currentTarget.value)
          setPage(0)
        }}
      />
      {rows.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE).map((block) => (
        <button
          type="button"
          key={blockCoordinates(block)}
          aria-pressed={
            !!selectedBlock && blockCoordinates(selectedBlock) === blockCoordinates(block)
          }
          onClick={() => {
            const selected = indexedBlock(blockIndex(blocks), block)
            if (selected) onSelect(selected)
          }}
        >
          {block.x}, {block.y}, {block.z}
        </button>
      ))}
      {!rows.length && <small>No matching known coordinates.</small>}
      {lastPage > 0 && (
        <div className="block-filter-actions">
          <button type="button" disabled={!currentPage} onClick={() => setPage(currentPage - 1)}>
            Previous coordinates
          </button>
          <small>
            Page {currentPage + 1} of {lastPage + 1} · {rows.length.toLocaleString()} blocks
          </small>
          <button
            type="button"
            disabled={currentPage >= lastPage}
            onClick={() => setPage(currentPage + 1)}
          >
            Next coordinates
          </button>
        </div>
      )}
    </div>
  )
}
