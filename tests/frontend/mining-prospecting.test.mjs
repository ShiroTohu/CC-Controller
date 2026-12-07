import assert from 'node:assert/strict'
import test from 'node:test'
import {
  DEFAULT_PROSPECTING_RADIUS,
  MAX_PROSPECTING_RADIUS,
  PROSPECTING_ORES,
  prospectingError
} from '../../frontend/src/renderer/src/lib/miningProspecting.ts'
import { submitMiningJob } from '../../frontend/src/renderer/src/hooks/useMiningJobs.ts'

const oreTypes = ['minecraft:diamond_ore', 'minecraft:deepslate_diamond_ore']
const home = { x: -7, y: 63, z: 0 }
const scope = 'world_id=1&dimension=minecraft%3Aoverworld'
const confirmation = {
  kind: 'prospecting', computer_id: 77, expected_home: home,
  y: 32, radius: DEFAULT_PROSPECTING_RADIUS, ore_types: oreTypes
}

test('prospecting form bounds are exact Y, bounded editable radius, and supported ores', () => {
  assert.equal(DEFAULT_PROSPECTING_RADIUS, 8)
  assert.equal(MAX_PROSPECTING_RADIUS, 16)
  assert.equal(PROSPECTING_ORES.length, 19)
  assert.equal(prospectingError(-64, 1, oreTypes, home), '')
  assert.equal(prospectingError(319, 16, oreTypes, home), '')
  for (const y of [-65, 320, NaN, 63.5]) assert.match(prospectingError(y, 8, oreTypes), /Y/)
  for (const radius of [0, 17, NaN, 1.5]) assert.match(prospectingError(63, radius, oreTypes), /radius/)
  for (const ores of [[], ['minecraft:stone'], ['mod:unreviewed_ore']])
    assert.match(prospectingError(63, 8, ores), /ore block/)
  assert.match(prospectingError(63, 8, oreTypes, { ...home, x: 30_000_000 }), /world boundary/)
})

function browser(t) {
  const document = { cookie: 'cc_csrf=prospecting-token' }
  Object.defineProperty(globalThis, 'document', { configurable: true, value: document })
  t.after(() => delete globalThis.document)
  return document
}

test('selected turtle starts prospecting with no mapped-block selection or assignment', async (t) => {
  browser(t)
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push([url, options.headers['X-CSRF-Token'], JSON.parse(options.body)])
    return Response.json({ id: 41, status: requests.length === 1 ? 'paused' : 'running' })
  })
  assert.equal((await submitMiningJob(scope, confirmation, () => true)).started, true)
  const { kind, ...body } = confirmation
  assert.deepEqual(requests, [
    [`/api/v1/mining/prospecting/jobs?${scope}`, 'prospecting-token', body],
    [`/api/v1/mining/jobs/41/control?${scope}`, 'prospecting-token', { action: 'resume' }]
  ])
  assert.equal('selection' in body, false)
})

for (const change of ['selection', 'session']) {
  test(`${change} change during prospecting creation never auto-resumes stale work`, async (t) => {
    const document = browser(t)
    let current = true
    const calls = t.mock.method(globalThis, 'fetch', async () => {
      if (change === 'session') document.cookie = 'cc_csrf=replacement'
      else current = false
      return Response.json({ id: 41, status: 'paused' })
    })
    assert.equal((await submitMiningJob(scope, confirmation, () => current)).started, false)
    assert.equal(calls.mock.callCount(), 1)
  })
}
