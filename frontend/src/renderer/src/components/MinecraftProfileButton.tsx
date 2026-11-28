import { useEffect, useState } from 'react'
import * as Popover from '@radix-ui/react-popover'
import { IconX } from '@tabler/icons-react'
import { useMinecraftProfile } from '../hooks/useMinecraftProfile'
import { MinecraftFace } from './MinecraftFace'
import { ExplorerTooltip } from './ExplorerTooltip'

export function MinecraftProfileButton({
  accountId,
  accountUsername
}: {
  accountId?: number
  accountUsername?: string
}): React.JSX.Element {
  const { profile, loading, busy, error, reload, update, setHat, reset } =
    useMinecraftProfile(accountId)
  const [identity, setIdentity] = useState('')
  const [message, setMessage] = useState('')
  useEffect(() => {
    setIdentity(profile.username || profile.uuid || '')
  }, [profile.username, profile.uuid])
  return (
    <Popover.Root>
      <span className="viewport-avatar">
        {accountUsername && (
          <span className="viewport-account-username" title={accountUsername}>
            {accountUsername}
          </span>
        )}
        <ExplorerTooltip label="Minecraft profile">
          <Popover.Trigger asChild>
            <button
              type="button"
              className="minecraft-profile-trigger"
              data-minecraft-profile-trigger
              aria-label={
                profile.username ? `Minecraft profile: ${profile.username}` : 'Minecraft profile'
              }
              disabled={!accountId}
            >
              <MinecraftFace profile={profile} />
            </button>
          </Popover.Trigger>
        </ExplorerTooltip>
      </span>
      <Popover.Portal>
        <Popover.Content
          className="minecraft-profile-panel"
          aria-label="Minecraft profile"
          side="bottom"
          align="end"
          sideOffset={6}
          collisionPadding={8}
          onPointerDown={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
          onWheel={(event) => event.stopPropagation()}
        >
          <header>
            <strong>Minecraft appearance</strong>
            <Popover.Close aria-label="Close Minecraft profile">
              <IconX size={16} aria-hidden="true" />
            </Popover.Close>
          </header>
          <div className="minecraft-profile-preview">
            <MinecraftFace profile={profile} size={48} />
            <span>
              {profile.username || 'Steve'}
              {profile.uuid && <small>UUID: {profile.uuid}</small>}
            </span>
          </div>
          <form
            onSubmit={(event) => {
              event.preventDefault()
              setMessage('')
              void update(identity.trim()).then((saved) => {
                if (saved) setMessage('Skin updated.')
              })
            }}
          >
            <label>
              Minecraft username or UUID
              <input
                aria-label="Minecraft username or UUID"
                autoComplete="off"
                spellCheck={false}
                maxLength={64}
                required
                value={identity}
                onChange={(event) => setIdentity(event.currentTarget.value)}
                disabled={loading || busy}
              />
            </label>
            <button type="submit" disabled={loading || busy || !identity.trim()}>
              {busy ? 'Saving…' : 'Update skin'}
            </button>
          </form>
          <label className="minecraft-hat-option">
            <input
              type="checkbox"
              checked={profile.show_hat}
              disabled={loading || busy}
              onChange={(event) => {
                setMessage('')
                void setHat(event.currentTarget.checked)
              }}
            />
            Show hat layer
          </label>
          <button
            type="button"
            disabled={loading || busy || !profile.uuid}
            onClick={() => {
              setMessage('')
              void reset().then((saved) => {
                if (saved) {
                  setIdentity('')
                  setMessage('Using Steve.')
                }
              })
            }}
          >
            Use Steve
          </button>
          {loading && <p role="status">Loading Minecraft profile…</p>}
          {error && (
            <p role="alert">
              {error}{' '}
              <button type="button" onClick={reload} disabled={loading || busy}>
                Reload saved profile
              </button>
            </p>
          )}
          {message && <p role="status">{message}</p>}
          <p className="minecraft-profile-note">
            Java Edition appearance only; this does not verify account ownership. Skins update only
            when you press Update skin. A failed update keeps the last saved skin.
          </p>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
