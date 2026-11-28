import type { ComponentProps, ReactNode } from 'react'
import { useRef } from 'react'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'

function MenuBody({ children }: { children: ReactNode }): React.JSX.Element {
  return (
    <>
      <div className="dropdown-menu-items">{children}</div>
      <DropdownMenu.Arrow className="dropdown-menu-arrow" width={18} height={9} asChild>
        <svg viewBox="0 0 18 9" aria-hidden="true">
          <path d="M0 0H18L9 9Z" fill="var(--panel-bg)" />
          <path d="M0 0L9 9L18 0" fill="none" stroke="var(--border-strong)" strokeWidth={1} />
        </svg>
      </DropdownMenu.Arrow>
    </>
  )
}

/** Scroll the items, not the panel, so the pointer arrow is never clipped. */
export function DropdownSurface({
  children,
  className = '',
  onPointerDownOutside,
  onCloseAutoFocus,
  ...props
}: ComponentProps<typeof DropdownMenu.Content>): React.JSX.Element {
  const pointerDismissal = useRef(false)
  return (
    <DropdownMenu.Content
      {...props}
      sideOffset={Math.max(props.sideOffset ?? 7, 7)}
      arrowPadding={4}
      className={`${className} dropdown-content-with-arrow`}
      onPointerDownOutside={(event) => {
        onPointerDownOutside?.(event)
        pointerDismissal.current = !event.defaultPrevented
      }}
      onCloseAutoFocus={(event) => {
        onCloseAutoFocus?.(event)
        if (pointerDismissal.current) event.preventDefault()
        pointerDismissal.current = false
      }}
    >
      <MenuBody>{children}</MenuBody>
    </DropdownMenu.Content>
  )
}

export function DropdownSubSurface({
  children,
  className = '',
  ...props
}: ComponentProps<typeof DropdownMenu.SubContent>): React.JSX.Element {
  return (
    <DropdownMenu.SubContent
      {...props}
      sideOffset={Math.max(props.sideOffset ?? 7, 7)}
      arrowPadding={4}
      className={`${className} dropdown-content-with-arrow`}
    >
      <MenuBody>{children}</MenuBody>
    </DropdownMenu.SubContent>
  )
}
