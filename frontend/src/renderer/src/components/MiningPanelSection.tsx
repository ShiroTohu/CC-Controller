import * as Collapsible from '@radix-ui/react-collapsible'
import { IconChevronDown } from '@tabler/icons-react'
import type { ReactNode } from 'react'

export function MiningPanelSection({
  title,
  summary,
  defaultOpen = false,
  children
}: {
  title: string
  summary?: ReactNode
  defaultOpen?: boolean
  children: ReactNode
}): React.JSX.Element {
  return (
    <Collapsible.Root className="settings-section mining-focus-section" defaultOpen={defaultOpen}>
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
