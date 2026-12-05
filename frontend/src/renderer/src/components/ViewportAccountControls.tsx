import { MinecraftProfileButton } from './MinecraftProfileButton'

export function ViewportAccountControls({
  accountId,
  accountUsername,
  open,
  onOpen,
  onLogout
}: {
  accountId?: number
  accountUsername?: string
  open: boolean
  onOpen?: () => void
  onLogout?: () => void
}): React.JSX.Element {
  return (
    <div className="viewport-account-controls" role="group" aria-label="Account">
      {!accountId && onOpen && (
        <button
          type="button"
          className="viewport-account-action"
          aria-expanded={open}
          aria-controls="login-controls"
          onClick={onOpen}
        >
          Login
        </button>
      )}
      {!!accountId && (
        <MinecraftProfileButton
          key={accountId}
          accountId={accountId}
          accountUsername={accountUsername}
          onLogout={onLogout}
          onSettings={onOpen}
        />
      )}
    </div>
  )
}
