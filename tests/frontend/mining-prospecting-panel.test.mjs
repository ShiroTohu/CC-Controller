// Render the actual TSX panel in memory with existing local dependencies only.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const require = createRequire(new URL('../../frontend/package.json', import.meta.url))
const { buildSync } = require('esbuild')
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const compiled = buildSync({
  entryPoints: [fileURLToPath(new URL(
    '../../frontend/src/renderer/src/components/MiningProspectingPanel.tsx', import.meta.url
  ))],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  jsx: 'automatic',
  external: ['react', 'react/jsx-runtime'],
  write: false
})
const component = { exports: {} }
new Function('require', 'module', 'exports', compiled.outputFiles[0].text)(
  require, component, component.exports
)
const { MiningProspectingPanel } = component.exports
const turtle = { id: 77, label: 'Prospector', type: 'turtle', x: -7, y: 63, z: 0, online: true }
const ready = {
  candidates: [{ computer_id: 77, ready: true, reason: null }],
  jobs: [], candidateError: '', jobError: '', pending: false
}
function panel(service = ready, props = {}) {
  return renderToStaticMarkup(React.createElement(MiningProspectingPanel, {
    turtle, service, scope: 'world_id=1&dimension=minecraft%3Aoverworld',
    live: true, enabled: true, ...props
  }))
}

test('real mining entry binds selected turtle and exposes exact Y, radius and unmapped ore filter', () => {
  const html = panel()
  assert.match(html, /Selected turtle: Prospector \(#77\)/)
  assert.match(html, /Prospecting Y/)
  assert.match(html, /min="-64" max="319" step="1" value="63"/)
  assert.match(html, /min="1" max="16" step="1" value="8"/)
  assert.match(html, /minecraft:deepslate_diamond_ore/)
  assert.match(html, /no off-level shaft digging/)
  assert.match(html, /<button type="button">Start bounded prospecting<\/button>/)
  assert.doesNotMatch(html, /Choose a turtle|Assign turtle|Search map/)
})

test('real panel blocks a second job, missing readiness, stale world, and open previews', () => {
  const blocked = [
    panel({ ...ready, jobs: [{ id: 21, computer_id: 77, status: 'paused', reason: 'Recovery' }] }),
    panel({ ...ready, candidates: [] }),
    panel({ ...ready, candidateError: 'Read failed' }),
    panel({ ...ready, jobError: 'Read failed' }),
    panel({ ...ready, pending: true }),
    panel(ready, { live: false }),
    panel(ready, { enabled: false }),
    panel(ready, { turtle: { ...turtle, online: false } })
  ]
  for (const html of blocked)
    assert.match(html, /<button type="button" disabled="">Start bounded prospecting<\/button>/)
  assert.match(blocked[0], /Job #21: paused · Recovery/)
  assert.match(blocked[0], /Pause, Resume, Cancel, and recovery/)
})
