import assert from 'node:assert/strict'
import test from 'node:test'
import { submitMiningJob } from '../../frontend/src/renderer/src/hooks/useMiningJobs.ts'
import { api } from '../../frontend/src/renderer/src/lib/api.ts'

const scope = 'world_id=4&dimension=minecraft%3Aoverworld'
const home = { x: -3, y: 63, z: 1 }
const runs = [{ y: 63, z: 1, min_x: -3, max_x: -1 }]
const mine = {
  kind: 'mine',
  computer_id: 7,
  expected_home: home,
  selection: {
    cuboids: [],
    run_shapes: [{ runs, block_types: ['minecraft:stone'] }],
    keep: [],
    painted: [],
    include_unmapped: true
  }
}
const saved = { id: 7, status: 'paused' }

function browser(t, cookie = '__Host-cc_csrf=original%2Dtoken') {
  const document = { cookie }
  Object.defineProperty(globalThis, 'document', { configurable: true, value: document })
  t.after(() => delete globalThis.document)
  return document
}

test('exact Mine uses a single scoped token for create and Resume', async (t) => {
  const document = browser(t)
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push([url, options.headers['X-CSRF-Token'], JSON.parse(options.body)])
    if (requests.length === 1) return Response.json(saved)
    // A different cookie at dispatch still cannot replace the bound header.
    document.cookie = '__Host-cc_csrf=new-session'
    return Response.json({ ...saved, status: 'running' })
  })
  assert.equal((await submitMiningJob(scope, mine, () => true)).started, true)
  const { kind, ...body } = mine
  assert.deepEqual(requests, [
    [`/api/v1/mining/jobs?${scope}`, 'original-token', body],
    [`/api/v1/mining/jobs/7/control?${scope}`, 'original-token', { action: 'resume' }]
  ])
})

for (const changed of ['cookie', 'scope', 'preview', 'logout', 'unmount']) {
  test(`a ${changed} change during save leaves the exact Quarry paused`, async (t) => {
    const document = browser(t)
    let stillCurrent = true
    const quarry = {
      kind: 'quarry',
      computer_id: 7,
      expected_home: home,
      plan: { runs, block_policy: { include: [], exclude: ['minecraft:stone'] } }
    }
    const calls = t.mock.method(globalThis, 'fetch', async (url, options) => {
      assert.equal(url, `/api/v1/mining/quarry/jobs?${scope}`)
      assert.deepEqual(JSON.parse(options.body).plan, quarry.plan)
      if (changed === 'cookie') document.cookie = 'cc_csrf=new-session'
      else if (changed === 'logout') document.cookie = ''
      else stillCurrent = false
      return Response.json(saved)
    })
    assert.deepEqual(await submitMiningJob(scope, quarry, () => stillCurrent), {
      job: saved,
      started: false
    })
    assert.equal(calls.mock.callCount(), 1)
  })
}

test('missing credentials and unconfirmed saves never dispatch Resume', async (t) => {
  const document = browser(t, '')
  const calls = t.mock.method(globalThis, 'fetch', async () => Response.json({}))
  await assert.rejects(submitMiningJob(scope, mine, () => true), /session is unavailable/)
  assert.equal(calls.mock.callCount(), 0)
  document.cookie = 'cc_csrf=original'
  await assert.rejects(submitMiningJob(scope, mine, () => true), /saved job ID/)
  assert.equal(calls.mock.callCount(), 1)
})

test('legacy Mine keeps its original payload shape', async (t) => {
  browser(t)
  const { run_shapes, ...selection } = mine.selection
  assert.ok(run_shapes.length)
  selection.cuboids = [{ lower: home, upper: home, block_types: null }]
  const calls = t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.includes('/control')) return Response.json({ ...saved, status: 'running' })
    assert.deepEqual(JSON.parse(options.body), {
      computer_id: mine.computer_id,
      expected_home: home,
      selection
    })
    return Response.json(saved)
  })
  assert.equal((await submitMiningJob(scope, { ...mine, selection }, () => true)).started, true)
  assert.equal(calls.mock.callCount(), 2)
})

test('a failed Resume keeps the saved paused result and default api uses current credentials', async (t) => {
  const document = browser(t)
  const csrf = []
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    csrf.push(options.headers['X-CSRF-Token'])
    if (csrf.length === 1) return Response.json(saved)
    if (csrf.length === 2) return Response.json({ detail: 'Turtle moved' }, { status: 409 })
    return Response.json({})
  })
  const result = await submitMiningJob(scope, mine, () => true)
  assert.equal(result.started, false)
  assert.deepEqual(result.job, saved)
  assert.match(result.error, /Turtle moved/)
  document.cookie = 'cc_csrf=next'
  await api('/mining/jobs')
  assert.deepEqual(csrf, ['original-token', 'original-token', 'next'])
})

test('a late bound-session 401 does not expire a different current session', async (t) => {
  const document = browser(t)
  const events = []
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { dispatchEvent: (event) => events.push(event.type) }
  })
  t.after(() => delete globalThis.window)
  t.mock.method(globalThis, 'fetch', async () => {
    document.cookie = 'cc_csrf=next'
    return Response.json({}, { status: 401 })
  })
  await assert.rejects(api('/mining/jobs', 'POST', {}, { csrfToken: 'original-token' }), /401/)
  assert.deepEqual(events, [])
  await assert.rejects(api('/mining/jobs'), /401/)
  assert.deepEqual(events, ['cc-auth-expired'])
})

test('a bound tokenless read cannot expire a replacement session', async (t) => {
  const document = browser(t, '')
  const events = []
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { dispatchEvent: (event) => events.push(event.type) }
  })
  t.after(() => delete globalThis.window)
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    assert.equal(options.headers['X-CSRF-Token'], undefined)
    return Response.json({}, { status: 401 })
  })
  const read = () => api('/mining/jobs', 'GET', undefined, { csrfToken: undefined })
  await assert.rejects(read(), /401/)
  assert.deepEqual(events, ['cc-auth-expired'])
  const pending = read()
  document.cookie = 'cc_csrf=next'
  await assert.rejects(pending, /401/)
  assert.deepEqual(events, ['cc-auth-expired'])
})

test('the API retains Retry-After for definitive rate limit responses', async (t) => {
  browser(t)
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ detail: 'Rate limited' }, { status: 429, headers: { 'Retry-After': '2' } })
  )
  await assert.rejects(api('/mining/jobs/7/control', 'POST', { action: 'pause' }), {
    status: 429,
    retryAfter: '2',
    message: 'Rate limited'
  })
})
