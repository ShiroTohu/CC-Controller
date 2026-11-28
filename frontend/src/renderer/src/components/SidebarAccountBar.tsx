import type { Account } from '../lib/api'
import { WorldSelector } from './WorldSelector'
import { ThemeSelector } from './ThemeSelector'

export function SidebarAccountBar({
  signedIn,
  open,
  onOpen,
  worlds,
  worldId,
  onWorldChange
}: {
  signedIn: boolean
  open: boolean
  onOpen: () => void
  worlds?: Account['worlds']
  worldId?: number
  onWorldChange?: (id: number) => void
}): React.JSX.Element {
  return (
    <div className="sidebar-account-bar" role="region" aria-label="Account">
      <WorldSelector worlds={worlds} worldId={worldId} onSelect={onWorldChange} />
      <ThemeSelector />
      <button
        type="button"
        className="sidebar-account-action"
        aria-expanded={open}
        aria-controls={signedIn ? 'access-settings' : 'login-controls'}
        onClick={onOpen}
      >
        {signedIn ? 'Account' : 'Login'}
      </button>
    </div>
  )
}
