import { useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import {
  IconCheck,
  IconChevronUp,
  IconCube,
  IconSearch,
  IconServer,
  IconX
} from '@tabler/icons-react'
import type { Account } from '../lib/api'

export function WorldPullupPanel({
  signedIn,
  worlds = [],
  worldId = 0,
  onWorldChange,
  onOpenChange
}: {
  signedIn: boolean
  worlds?: Account['worlds']
  worldId?: number
  onWorldChange?: (id: number) => void
  onOpenChange?: (open: boolean) => void
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const selected = worlds.find((world) => world.id === worldId)
  const query = search.trim().toLowerCase()
  const matches = worlds.filter((world) =>
    `${world.name} #${world.id}`.toLowerCase().includes(query)
  )
  const server = window.location.host || 'Current controller'
  const changeOpen = (value: boolean): void => {
    setOpen(value)
    if (value) setSearch('')
    onOpenChange?.(value)
  }
  return (
    <Dialog.Root modal={false} open={open} onOpenChange={changeOpen}>
      <div className="world-pullup-bar" inert={open}>
        <Dialog.Trigger asChild>
          <button
            type="button"
            data-world-selector
            data-world-panel-trigger
            disabled={!signedIn || !onWorldChange}
            aria-label={selected ? `Worlds and servers: ${selected.name}` : 'Worlds and servers'}
            title={signedIn ? 'Choose world / server' : 'Log in to choose a world'}
          >
            <IconCube size={18} stroke={1.5} aria-hidden="true" />
            <span>{selected?.name || 'Worlds & servers'}</span>
            <IconChevronUp size={16} aria-hidden="true" />
          </button>
        </Dialog.Trigger>
      </div>
      <Dialog.Content
        className="world-pullup-content"
        aria-label="World and server selector"
        onInteractOutside={(event) => event.preventDefault()}
      >
        <header className="world-pullup-header">
          <Dialog.Title>Worlds &amp; servers</Dialog.Title>
          <Dialog.Close aria-label="Close world selector">
            <IconX size={18} aria-hidden="true" />
          </Dialog.Close>
        </header>
        <Dialog.Description>Choose a world on the connected server.</Dialog.Description>
        <div className="world-pullup-server">
          <IconServer size={20} aria-hidden="true" />
          <div>
            <strong>Current server</strong>
            <span title={server}>{server}</span>
          </div>
          <small>Connected</small>
        </div>
        <label className="world-pullup-search">
          <IconSearch size={16} aria-hidden="true" />
          <input
            type="search"
            aria-label="Search worlds"
            placeholder="Search worlds…"
            value={search}
            maxLength={100}
            onChange={(event) => setSearch(event.currentTarget.value)}
          />
        </label>
        <div className="world-pullup-list">
          {matches.length ? (
            <ul aria-label="Available worlds">
              {matches.map((world) => (
                <li key={world.id}>
                  <button
                    type="button"
                    data-world-option={world.id}
                    aria-current={world.id === worldId ? 'true' : undefined}
                    onClick={() => {
                      changeOpen(false)
                      if (world.id !== worldId) onWorldChange?.(world.id)
                      requestAnimationFrame(() =>
                        document
                          .querySelector<HTMLButtonElement>('[data-world-panel-trigger]')
                          ?.focus()
                      )
                    }}
                  >
                    <IconCube size={20} stroke={1.5} aria-hidden="true" />
                    <span>
                      <strong>{world.name}</strong>
                      <small>World #{world.id}</small>
                    </span>
                    {world.id === worldId && <IconCheck size={18} aria-label="Current world" />}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p>{worlds.length ? 'No matching worlds.' : 'No worlds available on this server.'}</p>
          )}
        </div>
      </Dialog.Content>
    </Dialog.Root>
  )
}
