import { useRef } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { IconX } from '@tabler/icons-react'
import { CopyInput } from './CopyInput'

export function GpsSetupModal({
  worldName,
  dimension,
  onClose
}: {
  worldName: string
  dimension: string
  onClose: () => void
}): React.JSX.Element {
  const pointerOutside = useRef(false)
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
          className="enrollment-modal gps-setup-modal"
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
            <Dialog.Title>GPS setup</Dialog.Title>
            <Dialog.Close aria-label="Close GPS setup">
              <IconX size={18} aria-hidden="true" />
            </Dialog.Close>
          </header>
          <Dialog.Description>
            Set up ComputerCraft GPS for <strong>{worldName}</strong> ({dimension}).
          </Dialog.Description>
          <ol>
            <li>Use four GPS host computers with wireless modems, preferably Ender Modems.</li>
            <li>
              Arrange the hosts in three dimensions—not all on one flat plane—and configure each
              with its exact computer-block coordinates.
            </li>
            <li>Keep the hosts loaded and in the same dimension as the turtles.</li>
            <li>Equip the turtle with a wireless modem, then test GPS from its shell.</li>
          </ol>
          <CopyInput label="GPS test command" value="gps locate" />
          <p>
            <a href="https://tweaked.cc/guide/gps_setup.html" target="_blank" rel="noreferrer">
              Open the CC:Tweaked GPS setup guide
            </a>
          </p>
          <p className="enrollment-key-note">
            Setup guidance only: this does not register GPS hosts or enable GPS verification in the
            controller yet.
          </p>
          <div className="enrollment-modal-actions">
            <Dialog.Close>Close</Dialog.Close>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
