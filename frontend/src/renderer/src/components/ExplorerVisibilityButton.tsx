import { IconEye, IconEyeOff } from '@tabler/icons-react'
import { ExplorerTooltip } from './ExplorerTooltip'

export function ExplorerVisibilityButton({
  name,
  visible,
  disabled,
  detail,
  onToggle
}: {
  name: string
  visible: boolean | 'mixed'
  disabled?: boolean
  detail?: string
  onToggle: () => void
}): React.JSX.Element {
  const label = `${visible === true ? 'Hide' : 'Show'} ${name} in viewport`
  const Icon = visible === false ? IconEyeOff : IconEye
  return (
    <ExplorerTooltip label={detail || label}>
      <button
        type="button"
        className="device-visibility-toggle"
        aria-label={label}
        aria-pressed={visible}
        disabled={disabled}
        onPointerDown={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') event.stopPropagation()
        }}
        onClick={(event) => {
          event.stopPropagation()
          onToggle()
        }}
      >
        <Icon size={20} aria-hidden="true" />
      </button>
    </ExplorerTooltip>
  )
}
