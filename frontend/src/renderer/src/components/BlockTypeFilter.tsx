import { useMemo, useState } from 'react'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { IconArrowsSort, IconCheck } from '@tabler/icons-react'
import type { BlockData } from './BlockData'
import type { BlockSource } from '../lib/blockStore'
import { worldBlockTypes, sortBlockTypes } from '../lib/blockTypeFilter'
import type { BlockTypeSort } from '../lib/blockTypeFilter'
import { DropdownSurface } from './DropdownSurface'
import { BlockOccurrences } from './BlockOccurrences'

const sortOptions: { value: BlockTypeSort; label: string }[] = [
  { value: 'count-desc', label: 'Most blocks first' },
  { value: 'count-asc', label: 'Fewest blocks first' },
  { value: 'name-asc', label: 'Name A–Z' },
  { value: 'name-desc', label: 'Name Z–A' }
]

export function BlockTypeFilter({
  blocks,
  selected,
  onChange,
  policy = false,
  policyLabel = 'Cube block types',
  selectedBlock,
  onSelectBlock
}: {
  blocks: BlockSource
  selected: string[]
  onChange: (names: string[]) => void
  policy?: boolean
  policyLabel?: string
  selectedBlock?: BlockData | null
  onSelectBlock?: (block: BlockData) => void
}): React.JSX.Element {
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState<BlockTypeSort>('count-desc')
  const [expanded, setExpanded] = useState<string | null>(null)
  const types = useMemo(() => worldBlockTypes(blocks, selected), [blocks, selected])
  const sorted = useMemo(() => sortBlockTypes(types, sort), [types, sort])
  const selectedNames = useMemo(() => new Set(selected), [selected])
  const query = search.trim().toLowerCase()
  const matches = sorted.filter(([name]) => name.toLowerCase().includes(query))
  return (
    <section className="block-type-filter" aria-label={policy ? policyLabel : 'Block type filter'}>
      {!policy && (
        <header>
          <strong>Block filter</strong>
        </header>
      )}
      <input
        type="search"
        aria-label="Search block types"
        placeholder="Search block types…"
        value={search}
        maxLength={200}
        onChange={(event) => setSearch(event.currentTarget.value)}
      />
      <div className="block-filter-actions">
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <button
              type="button"
              className="block-filter-sort"
              aria-label="Sort block types"
              title={sortOptions.find((option) => option.value === sort)?.label}
            >
              <IconArrowsSort size={16} aria-hidden="true" /> Sort
            </button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownSurface
              className="explorer-view-menu"
              align="end"
              sideOffset={4}
              collisionPadding={8}
              aria-label="Block type sorting"
            >
              <DropdownMenu.RadioGroup
                value={sort}
                onValueChange={(value) => {
                  const option = sortOptions.find((option) => option.value === value)
                  if (option) setSort(option.value)
                }}
              >
                {sortOptions.map((option) => (
                  <DropdownMenu.RadioItem
                    key={option.value}
                    value={option.value}
                    className="explorer-view-option block-filter-sort-option"
                  >
                    <span>{option.label}</span>
                    <DropdownMenu.ItemIndicator className="dropdown-item-indicator">
                      <IconCheck size={16} aria-hidden="true" />
                    </DropdownMenu.ItemIndicator>
                  </DropdownMenu.RadioItem>
                ))}
              </DropdownMenu.RadioGroup>
            </DropdownSurface>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
        <button
          type="button"
          onClick={() => onChange(types.map(([name]) => name))}
          disabled={!types.length}
        >
          Select all types
        </button>
        <button type="button" onClick={() => onChange([])} disabled={!selected.length}>
          {policy ? 'Clear selected types' : 'Show all blocks'}
        </button>
      </div>
      <small role="status">
        {selected.length
          ? `${selected.length} types selected`
          : policy
            ? 'No types selected'
            : 'All blocks fully visible'}
      </small>
      <ul aria-label="World block types">
        {matches.map(([name, count]) => (
          <li key={name} data-selected={selectedNames.has(name) || undefined}>
            <div className="block-type-row">
              <label>
                <input
                  type="checkbox"
                  checked={selectedNames.has(name)}
                  onChange={(event) =>
                    onChange(
                      event.currentTarget.checked
                        ? [...selected, name]
                        : selected.filter((value) => value !== name)
                    )
                  }
                />
                <span>{name}</span>
                <small>{count.toLocaleString()}</small>
              </label>
              {!policy && onSelectBlock && count > 0 && (
                <button
                  type="button"
                  aria-label={`Expand ${name} coordinates`}
                  aria-expanded={expanded === name}
                  onClick={() => setExpanded(expanded === name ? null : name)}
                >
                  {expanded === name ? '−' : '+'}
                </button>
              )}
            </div>
            {!policy && onSelectBlock && expanded === name && (
              <BlockOccurrences
                key={name}
                name={name}
                blocks={blocks}
                selectedBlock={selectedBlock}
                onSelect={onSelectBlock}
              />
            )}
          </li>
        ))}
      </ul>
      {!matches.length && (
        <p>
          {types.length
            ? 'No matching block types.'
            : 'No known blocks in this world and dimension.'}
        </p>
      )}
    </section>
  )
}
