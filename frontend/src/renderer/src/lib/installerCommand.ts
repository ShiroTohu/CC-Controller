/** Defaults are editable: Minecraft may run on a different machine from the browser. */
import { gpsHostPoint } from './gpsLayout.ts'
import type { GPSPoint, GPSRole } from './gpsLayout.ts'
export function defaultInstallerServer(pageUrl: string, development: boolean): string {
  const url = new URL(pageUrl)
  if (!['http:', 'https:'].includes(url.protocol)) return ''
  if (development && ['5173', '5174'].includes(url.port)) url.port = '8000'
  return url.origin
}

export function controllerBaseURL(value: string): string {
  const input = value.trim()
  if (!input || /[\s"'\\]/.test(input))
    throw new Error('Enter an HTTP(S) controller API URL without spaces or quotes.')
  let url: URL
  try {
    url = new URL(input)
  } catch {
    throw new Error('Enter a complete controller API URL, including http:// or https://.')
  }
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    !url.hostname ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw new Error(
      'Use an HTTP(S) controller API URL without credentials, query parameters, or fragments.'
    )
  return url.href.replace(/\/+$/, '')
}

export function gpsSetupCommand(value: string, center?: GPSPoint, role?: GPSRole): string {
  const base = controllerBaseURL(value)
  if (center && role) {
    gpsHostPoint(center, role)
    return `wget run ${base}/gps-setup.lua ${base} ${center.x} ${center.y} ${center.z} ${role} guided`
  }
  return `wget run ${base}/gps-setup.lua ${base}`
}
export function gpsTerminalSetupCommand(value: string): string {
  const base=controllerBaseURL(value)
  return `wget run ${base}/gps-setup.lua ${base} session`
}

export function turtleInstallerCommand(value: string): string {
  const base = controllerBaseURL(value)
  return `wget run ${base}/install.lua ${base}`
}
