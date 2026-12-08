import { useId, useRef, useState } from 'react'
import * as ContextMenu from '@radix-ui/react-context-menu'
import * as Dialog from '@radix-ui/react-dialog'
import { IconPencil } from '@tabler/icons-react'
import { useAuthRequest } from '../hooks/useAuthRequest'

export type ExplorerRenameTarget = {
  kind: 'turtle' | 'job'
  name: string
  maxLength: number
  save: (name: string) => void | Promise<void>
}

export function ExplorerRenameItem({ onSelect }: { onSelect: () => void }): React.JSX.Element {
  return (
    <ContextMenu.Item className="explorer-view-option" onSelect={onSelect}>
      <IconPencil size={18} aria-hidden="true" />
      <span>Rename</span>
    </ContextMenu.Item>
  )
}

export function ExplorerRenameDialog({ target, onClose }: {
  target: ExplorerRenameTarget
  onClose: () => void
}): React.JSX.Element {
  const [name, setName] = useState(target.name)
  const input = useRef<HTMLInputElement>(null)
  const inputId = useId()
  const request = useAuthRequest()
  const trimmed = name.trim()
  return (
    <Dialog.Root open onOpenChange={(open) => { if (!open && !request.pending) onClose() }}>
      <Dialog.Portal>
        <Dialog.Overlay className="enrollment-modal-overlay" />
        <Dialog.Content
          className="enrollment-modal settings-confirm"
          aria-describedby={undefined}
          onOpenAutoFocus={(event) => {
            event.preventDefault()
            input.current?.focus()
            input.current?.select()
          }}
          onCloseAutoFocus={(event) => {
            const tree = document.querySelector<HTMLElement>('#device-explorer [role="tree"]')
            if (!tree) return
            event.preventDefault()
            tree.focus({ preventScroll: true })
          }}
        >
          <Dialog.Title>Rename {target.kind}</Dialog.Title>
          <form className="explorer-rename-form" onSubmit={(event) => {
            event.preventDefault()
            if (!trimmed || trimmed.length > target.maxLength || request.pending) return
            void request.run(async () => {
              if (trimmed !== target.name) await target.save(trimmed)
              if (request.active()) onClose()
            })
          }}>
            <label htmlFor={inputId}>Name</label>
            <input
              ref={input}
              id={inputId}
              value={name}
              onChange={(event) => setName(event.currentTarget.value)}
              maxLength={target.maxLength}
              disabled={request.pending}
              required
            />
            {request.error && <p role="alert">{request.error}</p>}
            <div className="enrollment-modal-actions">
              <Dialog.Close asChild>
                <button type="button" disabled={request.pending}>Cancel</button>
              </Dialog.Close>
              <button type="submit" disabled={!trimmed || request.pending}>
                {request.pending ? 'Saving…' : 'Save'}
              </button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
