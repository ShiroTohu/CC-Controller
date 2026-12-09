import * as Collapsible from '@radix-ui/react-collapsible'
import { IconChevronDown } from '@tabler/icons-react'
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'

export function MiningPanelSection({
  title,
  summary,
  defaultOpen = false,
  reveal = false,
  children
}: {
  title: string
  summary?: ReactNode
  defaultOpen?: boolean
  reveal?: boolean | string
  children: ReactNode
}): React.JSX.Element {
  const [open, setOpen] = useState(defaultOpen || !!reveal)
  useEffect(() => {
    if (reveal) setOpen(true)
  }, [reveal])
  return (
    <Collapsible.Root
      className="settings-section mining-focus-section"
      open={open}
      onOpenChange={setOpen}
    >
      <h3>
        <Collapsible.Trigger>
          <span>{title}</span>
          <span className="mining-section-summary">
            {summary !== undefined && <small>{summary}</small>}
            <IconChevronDown size={16} aria-hidden="true" />
          </span>
        </Collapsible.Trigger>
      </h3>
      <Collapsible.Content className="settings-section-content">{children}</Collapsible.Content>
    </Collapsible.Root>
  )
}
