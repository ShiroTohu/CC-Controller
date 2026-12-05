import { useEffect, useRef, useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { IconX } from '@tabler/icons-react'
import { api } from '../lib/api'
import { useAuthRequest } from '../hooks/useAuthRequest'
import type { Account } from '../lib/api'
import { WorldSelector } from './WorldSelector'
import { CopyInput } from './CopyInput'
import { defaultInstallerServer, turtleInstallerCommand } from '../lib/installerCommand'
import { getApiServer } from '../lib/apiServer'

type EnrollmentKey = { key: string; expires_at: number }

/** Mounted for one explicit Add turtle action; secrets never enter browser storage. */
export function TurtleEnrollmentModal({
  worldId,
  worldName,
  worlds,
  dimension,
  onClose
}: {
  worldId: number
  worldName: string
  worlds?: Account['worlds']
  dimension: string
  onClose: () => void
}): React.JSX.Element {
  const request = useAuthRequest()
  const started = useRef(false)
  const pointerOutside = useRef(false)
  const keyInput = useRef<HTMLInputElement>(null)
  const [issued, setIssued] = useState<EnrollmentKey | null>(null)
  const [expired, setExpired] = useState(false)
  const [selectedWorldId, setSelectedWorldId] = useState(worldId)
  const [serverUrl, setServerUrl] = useState(
    () =>
      getApiServer() ||
      import.meta.env.VITE_CONTROLLER_API_URL ||
      defaultInstallerServer(window.location.href, import.meta.env.DEV)
  )
  let installCommand = ''
  let installError = ''
  try {
    installCommand = turtleInstallerCommand(serverUrl)
  } catch (error) {
    installError = error instanceof Error ? error.message : 'Enter a valid controller API URL.'
  }
  const availableWorlds = worlds?.length ? worlds : [{ id: worldId, name: worldName }]
  const selectedWorldName =
    availableWorlds.find((world) => world.id === selectedWorldId)?.name || worldName
  const generate = (targetWorld = selectedWorldId): void => {
    void request.run(async () => {
      setIssued(null)
      setExpired(false)
      const result = await api<EnrollmentKey>('/enrollment-keys', 'POST', {
        world_id: targetWorld,
        dimension
      })
      if (!request.active()) return
      if (
        !result.key ||
        !Number.isFinite(result.expires_at) ||
        result.expires_at * 1000 <= Date.now()
      )
        throw new Error('The enrollment key has expired. Please try again.')
      setIssued(result)
    })
  }
  useEffect(() => {
    if (!started.current) {
      started.current = true
      generate()
    }
    // One mint per modal opening, including React Strict Mode; retries are explicit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => {
    if (!issued) return
    keyInput.current?.focus()
    keyInput.current?.select()
    const expire = (): void => {
      setIssued(null)
      setExpired(true)
    }
    const timer = window.setTimeout(expire, Math.max(0, issued.expires_at * 1000 - Date.now()))
    return () => window.clearTimeout(timer)
  }, [issued])

  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="enrollment-modal-overlay" />
        <Dialog.Content
          className="enrollment-modal"
          onPointerDown={(event) => event.stopPropagation()}
          onWheel={(event) => event.stopPropagation()}
          onPointerDownOutside={() => {
            pointerOutside.current = true
          }}
          onEscapeKeyDown={() => {
            pointerOutside.current = false
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            if (!pointerOutside.current)
              document.querySelector<HTMLButtonElement>('[data-explorer-add-trigger]')?.focus()
          }}
        >
          <header>
            <Dialog.Title>Add turtle</Dialog.Title>
            <Dialog.Close aria-label="Close turtle enrollment">
              <IconX size={18} aria-hidden="true" />
            </Dialog.Close>
          </header>
          <Dialog.Description>
            Generate a single-use key to link a turtle to your account in{' '}
            <strong>{selectedWorldName}</strong> ({dimension}).
          </Dialog.Description>
          <label className="enrollment-api-url">
            Controller API URL
            <input
              type="url"
              value={serverUrl}
              maxLength={2048}
              autoComplete="off"
              spellCheck={false}
              placeholder="http://your-server:8000"
              onChange={(event) => setServerUrl(event.currentTarget.value)}
            />
          </label>
          <p className="enrollment-key-note">
            Use this controller&apos;s API address as reachable from Minecraft. Changing this field
            only updates the install command.
          </p>
          {installCommand && <CopyInput label="Install command" value={installCommand} />}
          {installError && <p role="alert">{installError}</p>}
          <p className="enrollment-key-note">
            Run this command in the turtle&apos;s shell, then run <code>reboot</code>. Use an API
            address reachable from Minecraft; localhost refers to the machine running Minecraft.
          </p>
          <p className="enrollment-key-note">
            Existing controller configuration is preserved during reinstall.
          </p>
          <p className="enrollment-key-note">
            New turtles with a wireless or Ender modem try GPS automatically. Without a GPS fix,
            enter coordinates manually. Facing always needs confirmation.
          </p>
          {request.pending && <p role="status">Generating enrollment key…</p>}
          {request.error && <p role="alert">{request.error}</p>}
          {expired && <p role="status">This key has expired. Generate a new key to continue.</p>}
          {issued && (
            <>
              <div className="enrollment-key-label">
                <CopyInput
                  label="Enrollment key"
                  value={issued.key}
                  inputRef={keyInput}
                  expiresAt={issued.expires_at * 1000}
                />
              </div>
            </>
          )}
          <div className="enrollment-world-selector">
            <span>World</span>
            <WorldSelector
              worlds={availableWorlds}
              worldId={selectedWorldId}
              contentClassName="enrollment-world-menu"
              onSelect={
                request.pending
                  ? undefined
                  : (id) => {
                      if (id === selectedWorldId) return
                      setSelectedWorldId(id)
                      generate(id)
                    }
              }
            />
          </div>
          <p className="enrollment-key-note">
            Changing worlds generates a new key. Older keys keep their original world binding.
          </p>
          {issued && (
            <>
              <p>
                On the turtle, press <kbd>E</kbd> to enroll, paste this key, then press{' '}
                <kbd>Enter</kbd>.
              </p>
              <p className="enrollment-key-note">
                Single-use · expires {new Date(issued.expires_at * 1000).toLocaleString()} (30
                minutes).
              </p>
              <p className="enrollment-key-note">
                Keep this key private. Closing this window hides it, but does not revoke it.
              </p>
            </>
          )}
          <div className="enrollment-modal-actions">
            {(request.error || expired) && (
              <button type="button" disabled={request.pending} onClick={() => generate()}>
                {expired ? 'Generate new key' : 'Retry'}
              </button>
            )}
            <Dialog.Close>Close</Dialog.Close>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
