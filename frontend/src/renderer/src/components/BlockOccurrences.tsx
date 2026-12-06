import { useMemo, useState } from 'react'
import type { BlockData } from './BlockData'
import { blockCoordinates } from './blockEditorProperties'

const PAGE_SIZE = 40

/** Bounded DOM even when a type occurs hundreds of thousands of times. */
export function BlockOccurrences({
  name,
  blocks,
  selectedBlock,
  onSelect
}: {
  name: string
  blocks: BlockData[]
  selectedBlock?: BlockData | null
  onSelect: (block: BlockData) => void
}): React.JSX.Element {
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(0)
  const rows = useMemo(
    () =>
      blocks
        .filter(
          (block) =>
            block.name === name && blockCoordinates(block).includes(query.replace(/\s/g, ''))
        )
        .sort((a, b) => a.x - b.x || a.y - b.y || a.z - b.z),
    [blocks, name, query]
  )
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
          onClick={() => onSelect(block)}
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
