import * as AlertDialog from '@radix-ui/react-alert-dialog'
import * as ContextMenu from '@radix-ui/react-context-menu'
import { IconTrash } from '@tabler/icons-react'
import { useAuthRequest } from '../hooks/useAuthRequest'

export type ExplorerJobDeleteTarget = {
  name: string
  description?: string
  remove: () => void | Promise<void>
}

export type ExplorerJobDeleteAction = {
  unavailable?: string
  open: () => void
}

export function ExplorerJobDeleteItem({
  label = 'Delete job',
  unavailable,
  onSelect
}: {
  label?: string
  unavailable?: string
  onSelect: () => void
}): React.JSX.Element {
  return (
    <ContextMenu.Item
      className="explorer-view-option delete-turtle-action"
      disabled={!!unavailable}
      title={unavailable}
      onSelect={onSelect}
    >
      <IconTrash size={18} aria-hidden="true" />
      <span>{label}</span>
    </ContextMenu.Item>
  )
}

export function ExplorerJobDeleteDialog({
  target,
  onClose
}: {
  target: ExplorerJobDeleteTarget
  onClose: () => void
}): React.JSX.Element {
  const request = useAuthRequest()
  return (
    <AlertDialog.Root open onOpenChange={(open) => { if (!open && !request.pending) onClose() }}>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="enrollment-modal-overlay" />
        <AlertDialog.Content
          className="enrollment-modal settings-confirm"
          onCloseAutoFocus={(event) => {
            const tree = document.querySelector<HTMLElement>('#device-explorer [role="tree"]')
            if (!tree) return
            event.preventDefault()
            tree.focus({ preventScroll: true })
          }}
        >
          <AlertDialog.Title>Delete job?</AlertDialog.Title>
          <AlertDialog.Description>
            Delete <strong>{target.name}</strong> from Explorer? {target.description}
          </AlertDialog.Description>
          {request.error && <p role="alert">{request.error}</p>}
          <div className="enrollment-modal-actions">
            <AlertDialog.Cancel asChild>
              <button type="button" disabled={request.pending}>Cancel</button>
            </AlertDialog.Cancel>
            <button
              type="button"
              className="delete-turtle-action"
              disabled={request.pending}
              onClick={() => void request.run(async () => {
                await target.remove()
                if (request.active()) onClose()
              })}
            >
              {request.pending ? 'Deleting…' : 'Delete job'}
            </button>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  )
}
