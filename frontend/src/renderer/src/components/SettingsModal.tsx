import { useRef, useState } from 'react'
import type { ComponentProps } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { IconX } from '@tabler/icons-react'
import * as ToggleGroup from '@radix-ui/react-toggle-group'
import { AccessSettings } from './AccessSettings'
import { ExplorationAdminSettings } from './ExplorationAdminSettings'
import { KeybindSettings } from './KeybindSettings'
import { ResourcePackSettings } from './ResourcePackSettings'

/** Larger settings shell; existing working account/admin controls remain intact. */
export function SettingsModal(props: ComponentProps<typeof AccessSettings>): React.JSX.Element {
  const outside = useRef(false)
  const body = useRef<HTMLDivElement>(null)
  const [selected, setView] = useState<'settings' | 'account' | 'keybinds' | 'admin'>(() =>
    document.activeElement?.matches('[data-minecraft-profile-trigger]') ? 'account' : 'settings'
  )
  const view = selected === 'admin' && !props.user.is_server_admin ? 'settings' : selected
  const mainVisible = view === 'settings' || view === 'account'
  const returnFocus = useRef(
    document.activeElement instanceof HTMLElement &&
      document.activeElement.matches(
        '.viewport-account-action, [data-viewport-file-menu], [data-minecraft-profile-trigger]'
      )
      ? document.activeElement
      : document.querySelector<HTMLElement>('[data-viewport-file-menu]')
  )
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) props.close()
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="enrollment-modal-overlay" />
        <Dialog.Content
          className="enrollment-modal settings-modal"
          onPointerDownOutside={() => {
            outside.current = true
          }}
          onEscapeKeyDown={() => {
            outside.current = false
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            if (!outside.current) returnFocus.current?.focus()
          }}
        >
          <header>
            <Dialog.Title>Settings</Dialog.Title>
            <Dialog.Close aria-label="Close settings">
              <IconX size={18} aria-hidden="true" />
            </Dialog.Close>
          </header>
          <Dialog.Description>
            Account, organisation, device and controller settings.
          </Dialog.Description>
          <div className="settings-modal-layout">
            <nav className="settings-navigation" aria-label="Settings navigation">
              <ToggleGroup.Root
                type="single"
                orientation="vertical"
                value={view}
                onValueChange={(value) => {
                  if (
                    value === 'settings' ||
                    value === 'account' ||
                    value === 'keybinds' ||
                    (value === 'admin' && props.user.is_server_admin)
                  ) {
                    setView(value)
                    body.current?.scrollTo({ top: 0 })
                  }
                }}
                aria-label="Settings views"
              >
                <ToggleGroup.Item value="settings" aria-controls="settings-main-view">
                  Settings
                </ToggleGroup.Item>
                <ToggleGroup.Item value="account" aria-controls="settings-main-view">
                  Account
                </ToggleGroup.Item>
                <ToggleGroup.Item value="keybinds" aria-controls="keybinds-main-view">
                  Keybinds
                </ToggleGroup.Item>
                {props.user.is_server_admin && (
                  <ToggleGroup.Item value="admin" aria-controls="admin-main-view">
                    Admin
                  </ToggleGroup.Item>
                )}
              </ToggleGroup.Root>
            </nav>
            <div className="settings-modal-body" ref={body}>
              <div id="settings-main-view" hidden={!mainVisible} inert={!mainVisible}>
                {view === 'settings' && <ResourcePackSettings />}
                <AccessSettings
                  key={`${props.user.id}:${props.worldId}:${props.dimension}`}
                  {...props}
                  embedded
                  view={view === 'account' ? 'account' : 'settings'}
                />
              </div>
              <div id="keybinds-main-view" hidden={view !== 'keybinds'} inert={view !== 'keybinds'}>
                {view === 'keybinds' && <KeybindSettings />}
              </div>
              {props.user.is_server_admin && (
                <div id="admin-main-view" hidden={view !== 'admin'} inert={view !== 'admin'}>
                  {view === 'admin' && <ExplorationAdminSettings />}
                </div>
              )}
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
