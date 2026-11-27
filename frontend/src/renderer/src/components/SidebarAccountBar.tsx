export function SidebarAccountBar({
  signedIn,
  open,
  onOpen
}: {
  signedIn: boolean
  open: boolean
  onOpen: () => void
}): React.JSX.Element {
  return (
    <div className="sidebar-account-bar" role="region" aria-label="Account">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={signedIn ? 'access-settings' : 'login-controls'}
        onClick={onOpen}
      >
        {signedIn ? 'Account' : 'Login'}
      </button>
    </div>
  )
}
