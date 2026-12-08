import { ColorArea } from 'react-aria-components/ColorArea'
import { ColorField } from 'react-aria-components/ColorField'
import { ColorPicker } from 'react-aria-components/ColorPicker'
import { ColorSlider } from 'react-aria-components/ColorSlider'
import { ColorThumb } from 'react-aria-components/ColorThumb'
import { Input } from 'react-aria-components/Input'
import { Label } from 'react-aria-components/Label'
import { SliderTrack } from 'react-aria-components/Slider'
import { useThemeColors } from '../hooks/useTheme'
import { useContext, useEffect, useState } from 'react'
import { api, type Account } from '../lib/api'
import * as Collapsible from '@radix-ui/react-collapsible'
import { IconChevronDown } from '@tabler/icons-react'
import { useAuthRequest } from '../hooks/useAuthRequest'
import { ViewportAppearanceContext } from '../hooks/useViewportAppearance'
import { WorldLightingSettings } from './WorldLightingSettings'

export function WorldSettings({
  color,
  onChange,
  world,
  canEdit = false
}: {
  color: string | null
  onChange: (color: string | null) => void
  world?: Account['worlds'][number]
  canEdit?: boolean
}): React.JSX.Element {
  const viewport = useContext(ViewportAppearanceContext)
  const { background } = useThemeColors()
  const resolved = color ?? background
  const [address, setAddress] = useState(world?.server_address || '')
  const [pending, setPending] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [tickSpeed, setTickSpeed] = useState(String(world?.tick_speed ?? 20))
  const animationRequest = useAuthRequest()
  useEffect(() => setTickSpeed(String(world?.tick_speed ?? 20)), [world?.tick_speed])
  const serverSettings = world && (
    <form
      onSubmit={async (event) => {
        event.preventDefault()
        if (pending || !canEdit) return
        setPending(true)
        setFeedback('')
        try {
          await api(`/auth/worlds/${world.id}/server`, 'PUT', {
            server_address: address.trim()
          })
          setFeedback('Saved')
          window.dispatchEvent(new Event('cc-auth-refresh'))
        } catch (error) {
          setFeedback(error instanceof Error ? error.message : 'Could not save server address.')
        } finally {
          setPending(false)
        }
      }}
    >
      <label>
        Minecraft server address
        <input
          aria-label="Minecraft server address"
          value={address}
          maxLength={253}
          disabled={!canEdit || pending}
          placeholder="play.example.com:25565"
          onChange={(event) => setAddress(event.currentTarget.value)}
        />
      </label>
      <button disabled={!canEdit || pending} type="submit">
        {pending ? 'Saving…' : 'Save server address'}
      </button>
      {feedback && <p role="status">{feedback}</p>}
      <p>Optional. Public Java servers only; unavailable icons use a placeholder.</p>
    </form>
  )
  return (
    <section className="world-settings" aria-label="World settings">
      <header>
        <strong>World settings</strong>
      </header>
      {viewport && (
        <>
          <label className="world-fps-setting">
            <input
              type="checkbox"
              checked={viewport.settings.useWebGPU}
              onChange={(event) => viewport.update({ useWebGPU: event.currentTarget.checked })}
            />
            Use WebGPU (experimental)
          </label>
          <label className="world-fps-setting">
            <input
              type="checkbox"
              checked={viewport.settings.showFps}
              onChange={(event) => viewport.update({ showFps: event.currentTarget.checked })}
            />
            Show FPS counter
          </label>
          <label className="world-fps-setting">
            <input
              type="checkbox"
              checked={viewport.settings.showClouds}
              onChange={(event) => viewport.update({ showClouds: event.currentTarget.checked })}
            />
            Show clouds
          </label>
          <label className="world-fps-setting">
            <input
              type="checkbox"
              checked={viewport.settings.animateLeaves}
              onChange={(event) => viewport.update({ animateLeaves: event.currentTarget.checked })}
            />
            Animate leaves in the wind
          </label>
        </>
      )}
      <h3>Background color</h3>
      <label className="world-theme-color">
        <input
          type="checkbox"
          checked={color === null}
          onChange={(event) => onChange(event.currentTarget.checked ? null : background)}
        />
        Use theme color
        <span
          className="world-color-swatch"
          style={{ backgroundColor: resolved }}
          aria-hidden="true"
        />
      </label>
      {color !== null && (
        <ColorPicker value={color} onChange={(value) => onChange(value.toString('hex'))}>
          <ColorArea
            className="world-color-area"
            aria-label="Background color"
            colorSpace="hsb"
            xChannel="saturation"
            yChannel="brightness"
          >
            <ColorThumb className="world-color-thumb" />
          </ColorArea>
          <ColorSlider className="world-color-slider" colorSpace="hsb" channel="hue">
            <Label>Hue</Label>
            <SliderTrack className="world-color-track">
              <ColorThumb className="world-color-thumb" />
            </SliderTrack>
          </ColorSlider>
          <ColorField className="world-color-field">
            <Label>Hex color</Label>
            <Input />
          </ColorField>
        </ColorPicker>
      )}
      <p>
        Changes the viewport background and fog for this session. Theme color follows the active
        theme.
      </p>
      <WorldLightingSettings />
      <h3>Turtle animation</h3>
      <form
        className="world-animation-settings"
        aria-label="Turtle animation settings"
        onSubmit={(event) => {
          event.preventDefault()
          if (!world || !canEdit) return
          void animationRequest.run(async () => {
            const value = Number(tickSpeed)
            if (!tickSpeed.trim() || !Number.isFinite(value) || value < 1 || value > 1000)
              throw new Error('Enter a tick speed between 1 and 1000.')
            await api(`/auth/worlds/${world.id}/animation`, 'PUT', { tick_speed: value })
            if (animationRequest.active()) window.dispatchEvent(new Event('cc-auth-refresh'))
          }, 'Animation tick speed saved.')
        }}
      >
        <label>
          Tick speed (ticks/second)
          <input
            aria-label="World tick speed"
            type="number"
            min={1}
            max={1000}
            step="any"
            required
            value={tickSpeed}
            disabled={!world || !canEdit || animationRequest.pending}
            onChange={(event) => setTickSpeed(event.currentTarget.value)}
          />
        </label>
        <button type="submit" disabled={!world || !canEdit || animationRequest.pending}>
          {animationRequest.pending ? 'Saving…' : 'Save tick speed'}
        </button>
        <p>
          Default: 20. Controls visual movement and turns, not the Minecraft server or command rate.
        </p>
        {animationRequest.error && <p role="alert">{animationRequest.error}</p>}
        {animationRequest.message && <p role="status">{animationRequest.message}</p>}
      </form>
      {world && (
        <Collapsible.Root className="world-server-settings">
          <h3>
            <Collapsible.Trigger>
              Minecraft server
              <IconChevronDown size={16} aria-hidden="true" />
            </Collapsible.Trigger>
          </h3>
          <Collapsible.Content>{serverSettings}</Collapsible.Content>
        </Collapsible.Root>
      )}
    </section>
  )
}
