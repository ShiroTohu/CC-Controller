import * as AlertDialog from '@radix-ui/react-alert-dialog'
import type { ComputerData } from '../lib/worldState'
import { deviceName } from '../lib/devicePresentation'
import { api } from '../lib/api'
import { useAuthRequest } from '../hooks/useAuthRequest'

export function DeleteTurtleDialog({
  computer,
  worldId,
  dimension,
  onClose,
  onDeleted
}: {
  computer: ComputerData
  worldId: number
  dimension: string
  onClose: () => void
  onDeleted: () => void
}): React.JSX.Element {
  const request = useAuthRequest()
  return (
    <AlertDialog.Root
      open
      onOpenChange={(open) => {
        if (!open && !request.pending) onClose()
      }}
    >
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="enrollment-modal-overlay" />
        <AlertDialog.Content
          className="enrollment-modal settings-confirm"
          onPointerDown={(event) => event.stopPropagation()}
        >
          <AlertDialog.Title>Delete turtle?</AlertDialog.Title>
          <AlertDialog.Description>
            Remove {deviceName(computer)} (#{computer.id}) from the controller and revoke its
            connection? Saved map blocks and the physical Minecraft turtle will not be deleted.
            Re-enroll it to connect again.
          </AlertDialog.Description>
          {request.error && <p role="alert">{request.error}</p>}
          <div className="enrollment-modal-actions">
            <AlertDialog.Cancel asChild>
              <button type="button" disabled={request.pending}>
                Cancel
              </button>
            </AlertDialog.Cancel>
            <button
              type="button"
              className="delete-turtle-action"
              disabled={request.pending}
              onClick={() => {
                void request.run(async () => {
                  const query = new URLSearchParams({ world_id: String(worldId), dimension })
                  await api(`/computers/${computer.id}?${query}`, 'DELETE')
                  if (request.active()) {
                    onDeleted()
                    onClose()
                  }
                })
              }}
            >
              {request.pending ? 'Deleting…' : 'Delete turtle'}
            </button>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  )
}
