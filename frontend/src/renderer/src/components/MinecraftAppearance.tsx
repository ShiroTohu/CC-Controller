import { useEffect, useState } from 'react'
import { useMinecraftProfile } from '../hooks/useMinecraftProfile'
import { MinecraftFace } from './MinecraftFace'

export function MinecraftAppearance({ accountId }: { accountId: number }): React.JSX.Element {
  const { profile, loading, busy, error, reload, update, setHat, reset } =
    useMinecraftProfile(accountId)
  const [identity, setIdentity] = useState('')
  const [message, setMessage] = useState('')
  useEffect(() => {
    setIdentity(profile.username || profile.uuid || '')
  }, [profile.username, profile.uuid])
  return (
    <div className="minecraft-appearance">
      <div className="minecraft-profile-preview">
        <MinecraftFace profile={profile} size={48} />
        <span>
          {profile.username || 'Steve'}
          {profile.uuid && <small>UUID: {profile.uuid}</small>}
        </span>
      </div>
      <form
        aria-label="Minecraft appearance"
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
    </div>
  )
}
