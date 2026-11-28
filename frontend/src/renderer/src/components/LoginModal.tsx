import * as Dialog from '@radix-ui/react-dialog'
import { IconX } from '@tabler/icons-react'
import { Login } from './Login'
import type { Account, LoginOptions } from '../lib/api'
import { APP_VERSION } from '../lib/appVersion'
import loginHero from '../assets/login-hero.webp'

export function LoginModal({
  open,
  onOpenChange,
  options,
  onLogin
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  options: LoginOptions
  onLogin: (account: Account) => void
}): React.JSX.Element {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="login-modal-overlay" />
        <Dialog.Content
          className="login-modal"
          onOpenAutoFocus={(event) => {
            const input = document.querySelector<HTMLElement>(
              '#login-controls input[name="username"]:not(:disabled), #login-controls .auth-sso:not(:disabled)'
            )
            if (input) {
              event.preventDefault()
              input.focus()
            }
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            document.querySelector<HTMLButtonElement>('.viewport-account-action')?.focus()
          }}
        >
          <div className="login-hero">
            <img
              src={loginHero}
              alt="A ComputerCraft computer in a snowy Minecraft landscape"
              width={1200}
              height={654}
            />
            <span className="login-hero-version" aria-label={`Version ${APP_VERSION}`}>
              v{APP_VERSION}
            </span>
          </div>
          <div className="login-modal-form">
            <Dialog.Close className="login-modal-close" aria-label="Close login">
              <IconX size={18} aria-hidden="true" />
            </Dialog.Close>
            <Dialog.Title>Welcome to CC-Controller</Dialog.Title>
            <Dialog.Description>
              {options.login_mode === 'password'
                ? 'Log in with your account to access your worlds and devices.'
                : options.login_mode === 'oidc'
                  ? 'Log in with your single sign-on provider to continue.'
                  : 'Log in with your account or continue with single sign-on.'}
            </Dialog.Description>
            <Login options={options} onLogin={onLogin} />
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
