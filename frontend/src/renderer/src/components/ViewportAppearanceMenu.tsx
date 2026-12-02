import { useContext } from 'react'
import * as ToggleGroup from '@radix-ui/react-toggle-group'
import { IconCube, IconTexture, IconSun, IconWorld } from '@tabler/icons-react'
import { ViewportAppearanceContext } from '../hooks/useViewportAppearance'
import { isViewportMode } from '../lib/viewportAppearance'
import '../assets/viewport-appearance.css'

const modes = [
  { value: 'colors', label: 'Flat colors', icon: IconCube },
  { value: 'textures', label: 'Textures', icon: IconTexture },
  { value: 'lighting', label: 'Time-of-day lighting', icon: IconSun },
  { value: 'skybox', label: 'Skybox', icon: IconWorld }
]

export function ViewportAppearanceMenu(): React.JSX.Element | null {
  const viewport = useContext(ViewportAppearanceContext)
  if (!viewport) return null
  return (
    <ToggleGroup.Root
      className="viewport-appearance-menu"
      type="single"
      orientation="horizontal"
      aria-label="Viewport appearance"
      value={viewport.settings.mode}
      onValueChange={(mode) => {
        if (isViewportMode(mode)) viewport.update({ mode })
      }}
      onPointerDown={(event) => event.stopPropagation()}
      onWheel={(event) => event.stopPropagation()}
    >
      {modes.map(({ value, label, icon: Icon }) => (
        <ToggleGroup.Item key={value} value={value} title={label} aria-label={label}>
          <Icon size={16} stroke={1.5} aria-hidden="true" />
        </ToggleGroup.Item>
      ))}
    </ToggleGroup.Root>
  )
}
