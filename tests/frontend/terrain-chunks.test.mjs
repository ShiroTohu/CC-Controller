import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import test from 'node:test'
import { terrainChunks } from '../../frontend/src/renderer/src/lib/terrainChunks.ts'

globalThis.document ??= { cookie: '' }

const section = (x) => ({ x, y: 4, z: 0, revision: 'shared:1' })
const backgroundSections = Array.from({ length: 24 }, (_, index) => section(index + 10))
const cursor = '33,4,0'

function setup(t, fetchTerrain) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 })
  const requests = []
  t.mock.method(globalThis, 'fetch', (input, init) => {
    const url = new URL(input, 'http://localhost')
    const request = { at: Date.now(), after: url.searchParams.get('after') }
    if (init.method === 'GET') {
      request.lane = 'index'
    } else {
      request.lane = 'body'
      request.chunks = JSON.parse(init.body).chunks
    }
    requests.push(request)
    return Promise.resolve(fetchTerrain(request))
  })
  const loader = terrainChunks('world_id=1', () => {})
  t.after(() => loader.clear())
  const socket = { readyState: WebSocket.OPEN, send() {} }
  loader.watch(null, socket)
  return { loader, socket, requests }
}

async function advance(t, intervals) {
  await setImmediate()
  for (const ms of intervals) {
    t.mock.timers.tick(ms)
    await setImmediate()
  }
}

test('discovers without a camera watch and pages before draining distant bodies', async (t) => {
  const { requests } = setup(t, ({ lane, after }) => Response.json({
    chunks: lane === 'index' ? (after ? [section(34)] : backgroundSections) : [],
    next: lane === 'index' && !after ? cursor : null
  }))
  await advance(t, [250, 250, 250, 250, 250])
  assert.deepEqual(requests.map(({ lane, at }) => [lane, at]), [
    ['index', 0], ['body', 250], ['body', 500], ['body', 750], ['index', 1000], ['body', 1250]
  ])
  assert.equal(requests[4].after, cursor)
  assert.deepEqual(requests[5].chunks.map(({ x }) => x), [22, 23, 24, 25])
})

test('a body Retry-After leaves due index work eligible', async (t) => {
  let bodies = 0
  const { requests } = setup(t, ({ lane, after }) => {
    if (lane === 'index') {
      return Response.json({ chunks: after ? [section(34)] : backgroundSections, next: after ? null : cursor })
    }
    if (++bodies === 1) return Response.json({}, { status: 429, headers: { 'Retry-After': '3' } })
    return Response.json({ chunks: [] })
  })
  await advance(t, [250, 500, 250, 250, 1999, 1])
  assert.deepEqual(requests.map(({ lane, at }) => [lane, at]), [
    ['index', 0], ['body', 250], ['index', 1000], ['body', 3250]
  ])
})

test('nearby revisions use the fast lane and an index cooldown does not stop bodies', async (t) => {
  const { loader, socket, requests } = setup(t, ({ lane, after }) => {
    if (lane === 'body') return Response.json({ chunks: [] })
    if (after) {
      return Response.json({}, {
        status: 429,
        headers: { 'Retry-After': new Date(4000).toUTCString() }
      })
    }
    return Response.json({ chunks: backgroundSections, next: cursor })
  })
  loader.watch(section(0), socket)
  loader.change({
    generation: 2,
    chunks: [-2, -1, 0, 1, 2].flatMap((x) => [section(x), { ...section(x), z: 1 }])
  })
  await advance(t, [250, 250, 250, 250, 250])
  assert.deepEqual(requests.map(({ lane, at }) => [lane, at]), [
    ['index', 0], ['body', 250], ['body', 500], ['body', 750], ['body', 1000], ['index', 1250]
  ])
  assert.ok(requests[1].chunks.every(({ x }) => x < 3))
  assert.ok(requests[2].chunks.every(({ x }) => x < 3))
  assert.ok(requests[3].chunks.every(({ x }) => x >= 10))
  await advance(t, [250, 250, 250])
  assert.equal(requests.at(-1).lane, 'body')
  await advance(t, [250, 250, 250, 1249])
  assert.equal(requests.filter(({ lane }) => lane === 'index').length, 2)
  await advance(t, [1])
  assert.equal(requests.at(-1).lane, 'index')
  assert.equal(requests.at(-1).at, 4000)
})
