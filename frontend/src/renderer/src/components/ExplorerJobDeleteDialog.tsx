import { useContext } from 'react'
import * as AlertDialog from '@radix-ui/react-alert-dialog'
import * as ContextMenu from '@radix-ui/react-context-menu'
import { IconTrash } from '@tabler/icons-react'
import { useAuthRequest } from '../hooks/useAuthRequest'
import { FullscreenViewportContext } from '../hooks/useViewportFullscreen'

export type ExplorerJobDeleteTarget = {
  name: string
  description?: string
  returnFocus?: HTMLElement
  remove: () => void | Promise<void>
}

export type ExplorerJobDeleteAction = {
  unavailable?: string
  open: (returnFocus?: HTMLElement) => void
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
  const fullscreen = useContext(FullscreenViewportContext)
  const request = useAuthRequest()
  return (
    <AlertDialog.Root open onOpenChange={(open) => { if (!open && !request.pending) onClose() }}>
      <AlertDialog.Portal container={fullscreen}>
        <AlertDialog.Overlay className="enrollment-modal-overlay" />
        <AlertDialog.Content
          className="enrollment-modal settings-confirm"
          onCloseAutoFocus={(event) => {
            const previous = target.returnFocus
            const canRestore = previous?.isConnected && (!fullscreen || fullscreen.contains(previous))
            if (canRestore) {
              previous.focus({ preventScroll: true })
              if (document.activeElement === previous) {
                event.preventDefault()
                return
              }
            }
            const focus = fullscreen ?? (canRestore ? previous.closest<HTMLElement>('.viewport-scene') : null)
              ?? document.querySelector<HTMLElement>('#device-explorer [role="tree"]')
            if (!focus) return
            event.preventDefault()
            focus.focus({ preventScroll: true })
          }}
        >
          <AlertDialog.Title>Delete job?</AlertDialog.Title>
          <AlertDialog.Description>
            <strong>{target.name}</strong> will be deleted. {target.description}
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
