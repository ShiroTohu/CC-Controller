import { useRef, useState } from 'react'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { IconSettings, IconLogout } from '@tabler/icons-react'
import { DropdownSurface } from './DropdownSurface'
import { useMinecraftProfile } from '../hooks/useMinecraftProfile'
import { MinecraftFace } from './MinecraftFace'
import { ExplorerTooltip } from './ExplorerTooltip'
import { api } from '../lib/api'
import { useAuthRequest } from '../hooks/useAuthRequest'

export function MinecraftProfileButton({
  accountId,
  accountUsername,
  onLogout,
  onSettings
}: {
  accountId?: number
  accountUsername?: string
  onLogout?: () => void
  onSettings?: () => void
}): React.JSX.Element {
  const { profile } = useMinecraftProfile(accountId)
  const [open, setOpen] = useState(false)
  const openedBy = useRef<HTMLButtonElement | null>(null)
  const settingsOpened = useRef(false)
  const logout = useAuthRequest()
  return (
    <DropdownMenu.Root open={open} onOpenChange={setOpen}>
      <span className="viewport-avatar">
        <ExplorerTooltip label="Account menu">
          <DropdownMenu.Trigger asChild>
            <button
              type="button"
              className="minecraft-profile-trigger"
              data-minecraft-profile-trigger
              ref={openedBy}
              aria-label={accountUsername ? `Account menu for ${accountUsername}` : 'Account menu'}
              disabled={!accountId}
              onClick={(event) => {
                if (event.detail === 0) setOpen((value) => !value)
              }}
            >
              {accountUsername && (
                <span className="viewport-account-username">{accountUsername}</span>
              )}
              <MinecraftFace profile={profile} />
            </button>
          </DropdownMenu.Trigger>
        </ExplorerTooltip>
      </span>
      <DropdownMenu.Portal>
        <DropdownSurface
          className="minecraft-profile-panel explorer-view-menu viewport-menu-content"
          aria-label="Account menu"
          side="bottom"
          align="end"
          sideOffset={6}
          collisionPadding={8}
          onPointerDown={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
          onWheel={(event) => event.stopPropagation()}
          onCloseAutoFocus={(event) => {
            if (settingsOpened.current) {
              event.preventDefault()
              settingsOpened.current = false
            }
          }}
        >
          <DropdownMenu.Item
            asChild
            className="explorer-view-option"
            disabled={!onSettings || logout.pending}
            onSelect={() => {
              settingsOpened.current = true
              setOpen(false)
              requestAnimationFrame(() => {
                openedBy.current?.focus()
                onSettings?.()
              })
            }}
          >
            <button type="button" disabled={!onSettings || logout.pending}>
              <IconSettings size={18} aria-hidden="true" />
              <span>Account settings</span>
            </button>
          </DropdownMenu.Item>
          <DropdownMenu.Separator className="viewport-menu-separator" />
          <div className="minecraft-profile-account-actions">
            <DropdownMenu.Item
              asChild
              className="explorer-view-option logout-action"
              disabled={!onLogout || logout.pending}
              onSelect={(event) => {
                event.preventDefault()
                void logout.run(async () => {
                  await api('/auth/logout', 'POST')
                  if (logout.active()) onLogout?.()
                })
              }}
            >
              <button type="button" disabled={!onLogout || logout.pending}>
                <IconLogout size={18} aria-hidden="true" />
                <span>{logout.pending ? 'Logging out…' : 'Log out'}</span>
              </button>
            </DropdownMenu.Item>
            {logout.error && <p role="alert">{logout.error}</p>}
          </div>
        </DropdownSurface>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}
