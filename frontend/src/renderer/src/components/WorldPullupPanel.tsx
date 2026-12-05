import { useEffect, useRef, useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import {
  IconCheck,
  IconChevronUp,
  IconCube,
  IconSearch,
  IconServer,
  IconX,
  IconPlus
} from '@tabler/icons-react'
import type { Account } from '../lib/api'
import { WorldIcon } from './WorldIcon'
import { controllerOrigin } from '../lib/apiServer'

export function WorldPullupPanel({
  signedIn,
  worlds = [],
  worldId = 0,
  onWorldChange,
  onOpenChange,
  onCreateWorld
}: {
  signedIn: boolean
  worlds?: Account['worlds']
  worldId?: number
  onWorldChange?: (id: number) => void
  onOpenChange?: (open: boolean) => void
  onCreateWorld?: (name: string, serverAddress?: string) => Promise<void>
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [serverAddress, setServerAddress] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const inFlight = useRef(false),
    mounted = useRef(true)
  const createTrigger = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const selected = worlds.find((world) => world.id === worldId)
  const query = search.trim().toLowerCase()
  const matches = worlds.filter((world) =>
    `${world.name} #${world.id}`.toLowerCase().includes(query)
  )
  const server = new URL(controllerOrigin()).host || 'Current controller'
  const changeOpen = (value: boolean): void => {
    if (!value && inFlight.current) return
    setOpen(value)
    if (value) {
      setSearch('')
      setCreating(false)
      setName('')
      setServerAddress('')
      setError('')
    }
    onOpenChange?.(value)
  }
  const create = async (): Promise<void> => {
    if (inFlight.current || !onCreateWorld || !signedIn) return
    if (!name.trim()) {
      setError('Enter a world name.')
      return
    }
    inFlight.current = true
    setPending(true)
    setError('')
    try {
      await onCreateWorld(name.trim(), serverAddress.trim())
      if (mounted.current) {
        setCreating(false)
        setName('')
        setServerAddress('')
        setSearch('')
      }
    } catch (failure) {
      if (mounted.current)
        setError(failure instanceof Error ? failure.message : 'Could not create the world.')
    } finally {
      inFlight.current = false
      if (mounted.current) setPending(false)
    }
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
            {selected ? (
              <WorldIcon world={selected} />
            ) : (
              <IconCube size={18} stroke={1.5} aria-hidden="true" />
            )}
            <span>{selected?.name || 'Worlds & servers'}</span>
            <IconChevronUp size={16} aria-hidden="true" />
          </button>
        </Dialog.Trigger>
      </div>
      <Dialog.Content
        className="world-pullup-content"
        aria-label="World and server selector"
        onInteractOutside={(event) => event.preventDefault()}
        onEscapeKeyDown={(event) => {
          if (inFlight.current) event.preventDefault()
        }}
      >
        <header className="world-pullup-header">
          <Dialog.Title>Worlds &amp; servers</Dialog.Title>
          <Dialog.Close aria-label="Close world selector" disabled={pending}>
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
        {creating && onCreateWorld ? (
          <form
            className="world-pullup-create"
            aria-label="Create world"
            onSubmit={(event) => {
              event.preventDefault()
              void create()
            }}
          >
            <label>
              World name
              <input
                aria-label="World name"
                value={name}
                maxLength={120}
                required
                autoFocus
                disabled={pending}
                onChange={(event) => setName(event.currentTarget.value)}
              />
            </label>
            <label>
              Minecraft server address (optional)
              <input
                aria-label="Minecraft server address"
                value={serverAddress}
                maxLength={253}
                placeholder="play.example.com:25565"
                disabled={pending}
                onChange={(event) => setServerAddress(event.currentTarget.value)}
              />
            </label>
            {error && <p role="alert">{error}</p>}
            <div>
              <button type="submit" disabled={pending || !name.trim()}>
                {pending ? 'Creating…' : 'Create world'}
              </button>
              <button
                type="button"
                disabled={pending}
                onClick={() => {
                  setCreating(false)
                  setName('')
                  setServerAddress('')
                  setError('')
                  requestAnimationFrame(() => createTrigger.current?.focus())
                }}
              >
                Cancel
              </button>
            </div>
          </form>
        ) : (
          <button
            ref={createTrigger}
            className="world-pullup-create-trigger"
            type="button"
            data-create-world-trigger
            disabled={!signedIn || !onCreateWorld}
            title={
              onCreateWorld
                ? 'Create a world on this controller'
                : 'Only organisation owners and admins can create worlds'
            }
            onClick={() => {
              setCreating(true)
              setError('')
            }}
          >
            <IconPlus size={16} aria-hidden="true" /> Create world
          </button>
        )}
        <div className="world-pullup-list">
          {matches.length ? (
            <ul aria-label="Available worlds">
              {matches.map((world) => (
                <li key={world.id}>
                  <button
                    type="button"
                    data-world-option={world.id}
                    disabled={pending}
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
                    <WorldIcon world={world} />
                    <span>
                      <strong>{world.name}</strong>
                      <small>{world.server_address || `World #${world.id}`}</small>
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
