import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import test from 'node:test'
import { terrainChunks } from '../../frontend/src/renderer/src/lib/terrainChunks.ts'
import { materializeBlocks, observedNeighbor } from '../../frontend/src/renderer/src/lib/blockStore.ts'

globalThis.document ??= { cookie: '' }

const section = (x) => ({ x, y: 4, z: 0, revision: 'shared:1' })
const backgroundSections = Array.from({ length: 40 }, (_, index) => section(index + 10))
const cursor = '49,4,0'

function setup(t, fetchTerrain, observers, cache) {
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
  const publications = []
  const snapshots = []
  const loader = terrainChunks('world_id=1', (blocks) => {
    publications.push(materializeBlocks(blocks))
    snapshots.push(blocks)
  }, observers, cache)
  t.after(() => loader.clear())
  const socket = { readyState: WebSocket.OPEN, send() {} }
  loader.watch(null, socket)
  return { loader, socket, requests, publications, snapshots }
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
    chunks: lane === 'index' ? (after ? [section(50)] : backgroundSections) : [],
    next: lane === 'index' && !after ? cursor : null
  }))
  await advance(t, [250, 250, 250, 250, 250])
  assert.deepEqual(requests.map(({ lane, at }) => [lane, at]), [
    ['index', 0], ['body', 250], ['body', 500], ['body', 750], ['index', 1000], ['body', 1250]
  ])
  assert.equal(requests[4].after, cursor)
  assert.ok(requests.filter(({ lane }) => lane === 'body').every(({ chunks }) => chunks.length <= 8))
  assert.deepEqual(requests[5].chunks.map(({ x }) => x), [34, 35, 36, 37, 38, 39, 40, 41])
})

test('a body Retry-After leaves due index work eligible', async (t) => {
  let bodies = 0
  const { requests } = setup(t, ({ lane, after }) => {
    if (lane === 'index') {
      return Response.json({ chunks: after ? [section(50)] : backgroundSections, next: after ? null : cursor })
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
    ['index', 0], ['body', 250], ['body', 500], ['body', 750], ['index', 1000], ['body', 1250]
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

test('the first inventory is complete only after the last page and its bodies arrive', async (t) => {
  const stages = []
  const lastBody = Promise.withResolvers()
  const a = section(1)
  const b = section(2)
  setup(t, ({ lane, after, chunks }) => {
    if (lane === 'index') {
      return Response.json(after ? { chunks: [b], next: null } : { chunks: [a], next: '1,4,0' })
    }
    return chunks[0].x === a.x
      ? Response.json({ chunks: [{ ...a, blocks: [], air: [1] }] })
      : lastBody.promise
  }, { discovery: (stage) => stages.push(stage) })

  await advance(t, [250, 750])
  assert.deepEqual(stages, ['loading'])
  await advance(t, [250])
  assert.deepEqual(stages, ['loading'])
  lastBody.resolve(Response.json({ chunks: [{ ...b, blocks: [] }] }))
  await advance(t, [])
  assert.deepEqual(stages, ['loading', 'ready'])
})

test('an empty inventory completes without any body requests', async (t) => {
  const stages = []
  const { requests } = setup(t, () => Response.json({ chunks: [], next: null }), {
    discovery: (stage) => stages.push(stage)
  })
  await advance(t, [250])
  assert.deepEqual(stages, ['ready'])
  assert.deepEqual(requests.map(({ lane }) => lane), ['index'])
})

test('a deletion observed while fetching a section wins over its late response', async (t) => {
  const delayed = Promise.withResolvers()
  const first = section(0)
  const stone = { x: 0, y: 64, z: 0, name: 'minecraft:stone', direction: null }
  let bodies = 0
  const { loader, socket, publications } = setup(t, ({ lane }) => {
    if (lane === 'index') return Response.json({ chunks: [first], next: null })
    if (++bodies === 1) return Response.json({ chunks: [{ ...first, blocks: [stone] }] })
    return delayed.promise
  })
  loader.watch(first, socket)
  await advance(t, [250])
  assert.deepEqual(publications, [[stone]])
  loader.change({ generation: 2, chunks: [{ ...first, revision: 'shared:2' }] })
  await advance(t, [250])
  assert.equal(bodies, 2)
  loader.change({ generation: 2, chunks: [{ ...first, revision: 'shared:0' }] })
  delayed.resolve(Response.json({ chunks: [{ ...first, revision: 'shared:2', blocks: [stone] }] }))
  await advance(t, [])
  assert.deepEqual(publications, [[stone], []])
})

test('an auth reset starts fresh discovery even if the old body has not returned', async (t) => {
  const delayed = Promise.withResolvers()
  const stages = []
  const first = section(0)
  let indexes = 0
  const { loader, socket, publications } = setup(t, ({ lane }) =>
    lane === 'index' ? Response.json({ chunks: ++indexes === 1 ? [first] : [], next: null }) : delayed.promise,
  { discovery: (stage) => stages.push(stage) })
  await advance(t, [250])
  loader.clear()
  loader.watch(null, socket)
  await advance(t, [])
  assert.deepEqual(stages, ['loading', 'discovering', 'ready'])
  delayed.resolve(Response.json({
    chunks: [{ ...first, blocks: [{ x: 0, y: 64, z: 0, name: 'minecraft:stone' }] }]
  }))
  await advance(t, [])
  assert.deepEqual(publications, [[]])
  assert.deepEqual(stages, ['loading', 'discovering', 'ready'])
})

test('warm discovery reuses matching packed sections and only requests changed bodies', async (t) => {
  const stored = new Map()
  const cache = {
    async read(keys) { return keys.map((key) => stored.get(key)) },
    async write(sections) {
      for (const [key, value] of sections) stored.set(key, structuredClone(value))
    }
  }
  let stamp = '12'.repeat(16)
  const first = section(0)
  let second = section(1)
  const stone = { x: 0, y: 64, z: 0, name: 'minecraft:oak_stairs', direction: null,
    state: { facing: 'north' }, manual_state: { facing: 'east' } }
  const { loader, socket, requests, snapshots } = setup(t, ({ lane, chunks }) => {
    const current = [first, second]
    return Response.json({
      cache_epoch: stamp,
      chunks: lane === 'index' ? current : chunks.map(({ x }) => ({
        ...current[x],
        blocks: x === 0 ? [stone] : [],
        air: [1]
      })),
      next: null
    })
  }, undefined, cache)
  await advance(t, [250])
  assert.equal(stored.size, 2)

  loader.clear()
  second = { ...second, revision: 'shared:2' }
  requests.length = 0
  loader.watch(null, socket)
  await advance(t, [250])
  assert.deepEqual(requests.map(({ lane, chunks }) => [lane, chunks?.map(({ x }) => x)]), [
    ['index', undefined], ['body', [1]]
  ])
  const warm = snapshots.at(-1)
  assert.deepEqual(materializeBlocks(warm), [stone])
  assert.equal(observedNeighbor(warm, { ...stone, x: 1 }), null)
  assert.equal(observedNeighbor(warm, { ...stone, x: 2 }), undefined)
  assert.equal(stored.get('1,4,0').revision, 'shared:2')

  loader.clear()
  stamp = '34'.repeat(16)
  requests.length = 0
  loader.watch(null, socket)
  await advance(t, [250])
  assert.deepEqual(requests.find(({ lane }) => lane === 'body').chunks.map(({ x }) => x), [0, 1])
})

test('a cache result cannot republish terrain after authorization is cleared', async (t) => {
  const stamp = '12'.repeat(16)
  const entered = Promise.withResolvers()
  const held = Promise.withResolvers()
  const { loader, publications } = setup(t, () =>
    Response.json({ chunks: [section(0)], next: null, cache_epoch: stamp }), undefined, {
    read() {
      entered.resolve()
      return held.promise
    }
  })
  await advance(t, [250])
  await entered.promise
  loader.clear()
  held.resolve([{
    epoch: stamp,
    revision: 'shared:1',
    data: Uint16Array.of(0, 0),
    palette: [{ name: 'minecraft:stone', direction: null }]
  }])
  await advance(t, [])
  assert.deepEqual(publications, [[]])
})
