import { useRef } from 'react'
import type { ComponentProps } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { IconX } from '@tabler/icons-react'
import { AccessSettings } from './AccessSettings'
import { ResourcePackSettings } from './ResourcePackSettings'

/** Larger settings shell; existing working account/admin controls remain intact. */
export function SettingsModal(props: ComponentProps<typeof AccessSettings>): React.JSX.Element {
  const outside = useRef(false)
  const returnFocus = useRef(document.activeElement instanceof HTMLElement && document.activeElement.matches('.viewport-account-action, [data-viewport-file-menu]')
    ? document.activeElement : document.querySelector<HTMLElement>('[data-viewport-file-menu]'))
  return <Dialog.Root open onOpenChange={(open) => { if (!open) props.close() }}>
    <Dialog.Portal>
      <Dialog.Overlay className="enrollment-modal-overlay" />
      <Dialog.Content className="enrollment-modal settings-modal"
        onPointerDownOutside={() => { outside.current = true }}
        onEscapeKeyDown={() => { outside.current = false }}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          if (!outside.current) returnFocus.current?.focus()
        }}>
        <header><Dialog.Title>Settings</Dialog.Title>
          <Dialog.Close aria-label="Close settings"><IconX size={18} aria-hidden="true" /></Dialog.Close>
        </header>
        <Dialog.Description>Account, organisation, device and controller settings.</Dialog.Description>
        <div className="settings-modal-body">
          <ResourcePackSettings />
          <AccessSettings {...props} embedded />
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>
}
