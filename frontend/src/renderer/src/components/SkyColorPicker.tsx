import * as Popover from '@radix-ui/react-popover'
import { ColorArea } from 'react-aria-components/ColorArea'
import { ColorField } from 'react-aria-components/ColorField'
import { ColorPicker } from 'react-aria-components/ColorPicker'
import { ColorSlider } from 'react-aria-components/ColorSlider'
import { ColorThumb } from 'react-aria-components/ColorThumb'
import { Input } from 'react-aria-components/Input'
import { Label } from 'react-aria-components/Label'
import { SliderTrack } from 'react-aria-components/Slider'

const rgbChannels = ['red', 'green', 'blue'] as const

export function SkyColorPicker({
  label,
  color,
  open,
  onOpenChange,
  onColorChange
}: {
  label: string
  color: string
  open: boolean
  onOpenChange: (open: boolean) => void
  onColorChange: (value: string) => void
}): React.JSX.Element {
  return (
    <Popover.Root open={open} onOpenChange={onOpenChange}>
      <Popover.Trigger
        type="button"
        className="world-sky-swatch"
        aria-label={label}
        title={`${label}: ${color}`}
        style={{ backgroundColor: color }}
      />
      <Popover.Portal>
        <Popover.Content
          className="world-sky-picker"
          side="left"
          align="start"
          sideOffset={8}
          collisionPadding={8}
          aria-label={label}
        >
          <strong>{label}</strong>
          <ColorPicker
            value={color}
            onChange={(value) => onColorChange(value.toString('hex').toLowerCase())}
          >
            <ColorArea
              className="world-sky-picker-area"
              aria-label="Saturation and brightness"
              colorSpace="hsb"
              xChannel="saturation"
              yChannel="brightness"
            >
              <ColorThumb className="world-sky-picker-thumb" />
            </ColorArea>
            <ColorSlider colorSpace="hsb" channel="hue">
              <Label>Hue</Label>
              <SliderTrack className="world-sky-picker-track">
                <ColorThumb className="world-sky-picker-thumb" />
              </SliderTrack>
            </ColorSlider>
            <ColorField className="world-sky-picker-field">
              <Label>Hex</Label>
              <Input
                onInput={(event) => {
                  const value = event.currentTarget.value.trim()
                  if (/^#?[0-9a-f]{6}$/i.test(value)) {
                    onColorChange(`#${value.replace(/^#/, '').toLowerCase()}`)
                  }
                }}
              />
            </ColorField>
            <div className="world-sky-picker-rgb">
              {rgbChannels.map((channel, index) => (
                <ColorField
                  key={channel}
                  className="world-sky-picker-field"
                  colorSpace="rgb"
                  channel={channel}
                >
                  <Label>{channel[0].toUpperCase() + channel.slice(1)}</Label>
                  <Input
                    onInput={(event) => {
                      const value = event.currentTarget.value
                      const byte = Number(value)
                      if (!/^\d{1,3}$/.test(value) || byte > 255) return
                      const offset = 1 + 2 * index
                      onColorChange(
                        `${color.slice(0, offset)}${byte.toString(16).padStart(2, '0')}${color.slice(offset + 2)}`
                      )
                    }}
                  />
                </ColorField>
              ))}
            </div>
          </ColorPicker>
          <Popover.Close type="button">Done</Popover.Close>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
