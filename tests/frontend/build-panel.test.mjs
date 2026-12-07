// Render the real React components with the existing Vite/esbuild dependencies.
// No server, browser profile, backend or live service is started.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'

const require = createRequire(new URL('../../frontend/package.json', import.meta.url))
const { build } = require('esbuild')
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const source = new URL('../../frontend/src/renderer/src/components/BuildPanel.tsx', import.meta.url)
const bundle = await build({
  entryPoints: [source.pathname], bundle: true, packages: 'external',
  write: false, platform: 'node', format: 'cjs', jsx: 'automatic'
})
const compiled = { exports: {} }
new Function('require', 'module', 'exports', bundle.outputFiles[0].text)(
  require, compiled, compiled.exports
)
const { BuildPanel, BuildJobsExplorer } = compiled.exports
const service = {
  blocks: [], jobs: [], materials: ['minecraft:stone', 'minecraft:glass'],
  error: '', pending: false, update() {}, clear() {}, confirm() {}, control() {}
}
const turtle = {
  id: 7, label: 'Builder', online: true, build_control: true,
  inventory: {
    1: { name: 'minecraft:stone', count: 2 },
    2: { name: 'minecraft:stone', count: 1 },
    3: { name: 'minecraft:water_bucket', count: 1 }
  }
}
const panel = (device, workflow = service) => renderToStaticMarkup(React.createElement(BuildPanel, {
  turtle: device, service: workflow, live: true, material: '', erase: false,
  onMaterial() {}, onErase() {}
}))

test('the actual Build panel shows only the selected turtle inventory', () => {
  const first = panel(turtle)
  assert.match(first, /minecraft:stone ×3/)
  assert.match(first, /minecraft:water_bucket ×1 \(unsupported\)/)
  assert.doesNotMatch(first, /<option[^>]+value="minecraft:glass"/)
  const second = panel({ ...turtle, id: 8, label: 'Other',
    inventory: { 1: { name: 'minecraft:glass', count: 4 } } })
  assert.match(second, /Other #8/)
  assert.match(second, /minecraft:glass ×4/)
  assert.doesNotMatch(second, /minecraft:stone/)
})

test('old controllers show update required and cannot confirm', () => {
  const html = panel({ ...turtle, build_control: false }, {
    ...service, blocks: [{ x: -7, y: 64, z: 0, block_type: 'minecraft:stone' }]
  })
  assert.match(html, /Update the connected turtle controller/)
  assert.match(html, /<button[^>]+disabled=""[^>]*>Confirm Build/)
})

test('submitted durable Build jobs render in the Explorer with progress and resume', () => {
  const html = renderToStaticMarkup(React.createElement(BuildJobsExplorer, {
    service: { ...service, jobs: [{
      id: 13, computer_id: 7, placed: 4, total: 9, status: 'paused',
      reason: 'Waiting for supplies; refill and Resume'
    }] }
  }))
  assert.match(html, /Submitted build jobs/)
  assert.match(html, /Build #13 · Turtle #7 · 4\/9 · paused/)
  assert.match(html, /Waiting for supplies/)
  assert.match(html, /<button type="button">Resume/)
})
