import assert from 'node:assert/strict'
import test from 'node:test'
import { immediateMineRequest } from '../../frontend/src/renderer/src/lib/turtleMining.ts'
import { submitMiningJob } from '../../frontend/src/renderer/src/hooks/useMiningJobs.ts'

const turtle = { id: 73, x: -3, y: 64, z: 7 }
const block = { name: 'minecraft:stone', x: -3, y: 63, z: 7 }
const deposit = { x: 100, y: 70, z: -40 }

test('immediate Mine binds selected turtle and one frozen mapped target, with unmapped deposit', () => {
  const request = immediateMineRequest(turtle, block, deposit)
  assert.equal(request.computer_id, turtle.id)
  assert.deepEqual(request.expected_home, { x: -3, y: 64, z: 7 })
  assert.deepEqual(request.deposit_point, deposit)
  assert.deepEqual(request.selection.painted, [{ x: -3, y: 63, z: 7, block_type: block.name }])
  assert.equal(request.selection.include_unmapped, false)
  assert.deepEqual(request.selection.cuboids, [])
  assert.equal('deposit_point' in immediateMineRequest(turtle, block), false)
  assert.throws(() => immediateMineRequest(turtle, block, { ...deposit, y: NaN }), /integer/)
})

test('immediate Mine submits and starts without a confirmation or second assignment', async (t) => {
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { cookie: 'cc_csrf=token' } })
  t.after(() => delete globalThis.document)
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push([url, JSON.parse(options.body)])
    return Response.json({ id: 12, computer_id: 73, status: requests.length === 1 ? 'paused' : 'running' })
  })
  const response = await submitMiningJob('world_id=1', immediateMineRequest(turtle, block, deposit), () => true)
  assert.equal(response.started, true)
  assert.equal(requests[0][1].computer_id, 73)
  assert.deepEqual(requests[0][1].deposit_point, deposit)
  assert.match(requests[1][0], /jobs\/12\/control/)
})

test('server busy rejection is surfaced with no resume, replacement or append', async (t) => {
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { cookie: 'cc_csrf=token' } })
  t.after(() => delete globalThis.document)
  const calls = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ detail: 'Turtle already has an unfinished Mine' }, { status: 409 }))
  await assert.rejects(
    submitMiningJob('world_id=1', immediateMineRequest(turtle, block), () => true),
    /unfinished Mine/
  )
  assert.equal(calls.mock.callCount(), 1)
})
