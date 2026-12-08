import test from 'node:test'
import assert from 'node:assert/strict'
import {
  hiddenComputerIds,
  parseHiddenIds,
  parseVisibilityPreferences,
  serializeVisibilityPreferences,
  setComputerVisibility,
  setFolderVisibility,
  visibilityStorageKey
} from '../../frontend/src/renderer/src/lib/visibilityPreferences.ts'

const reopen = value => parseVisibilityPreferences(serializeVisibilityPreferences(value))
const empty = () => parseVisibilityPreferences(null)
const folders = [{ id: 10, computer_ids: [1, 2] }]

test('explicit Hide and Show both survive reopening, without changing other turtles', () => {
  let value = setComputerVisibility(empty(), [1, 9], false)
  assert.deepEqual(hiddenComputerIds(reopen(value), folders), [1, 9])
  value = setComputerVisibility(reopen(value), [1], true)
  assert.deepEqual(hiddenComputerIds(reopen(value), folders), [9])
})

test('folders persist their identity, including empty folders and newly added members', () => {
  let value = reopen(setFolderVisibility(empty(), 10, [1, 2], false))
  assert.deepEqual(value.hiddenFolders, [10])
  const changed = [{ id: 10, computer_ids: [1, 2, 3] }]
  assert.deepEqual(hiddenComputerIds(value, changed), [1, 2, 3])
  value = reopen(setComputerVisibility(value, [1], true))
  assert.deepEqual(hiddenComputerIds(value, changed), [2, 3], 'child Show overrides hidden folder')
  value = reopen(setFolderVisibility(value, 10, [1, 2, 3], true))
  assert.deepEqual(hiddenComputerIds(value, changed), [])
  assert.deepEqual(value.hiddenFolders, [])
  value = reopen(setFolderVisibility(value, 20, [], false))
  assert.deepEqual(value.hiddenFolders, [20])
  assert.deepEqual(hiddenComputerIds(value, [{ id: 20, computer_ids: [4] }]), [4])
  value = reopen(setFolderVisibility(value, 20, [], true))
  assert.deepEqual(hiddenComputerIds(value, [{ id: 20, computer_ids: [4] }]), [])
})

test('hidden drafts and individual shapes round-trip; Show removes the saved hiding', () => {
  let value = empty()
  value.drafts = new Map([['draft-a', 'all'], ['draft-b', new Set(['shape-1', 'shape-2'])]])
  value = reopen(value)
  assert.equal(value.drafts.get('draft-a'), 'all')
  assert.deepEqual([...value.drafts.get('draft-b')], ['shape-1', 'shape-2'])
  value.drafts = new Map()
  assert.equal(reopen(value).drafts.size, 0)
})

test('malformed storage is safe, and region IDs are validated and deduplicated', () => {
  for (const raw of [null, '{broken', 'null', '1', '[]'])
    assert.deepEqual(parseVisibilityPreferences(raw), empty())
  assert.deepEqual(parseHiddenIds('[1,1,2,-1,0,1.2,"3",null]'), [1, 2])
  const value = parseVisibilityPreferences('{"hiddenIds":[1,"bad"],"drafts":{"a":"invalid","b":["ok",7]}}')
  assert.deepEqual(value.hiddenIds, [1])
  assert.deepEqual([...value.drafts], [['b', new Set(['ok'])]])
  assert.deepEqual(value.jobs, {})
})

test('job visibility round-trips independently for overlapping job IDs', () => {
  const value = parseVisibilityPreferences(JSON.stringify({ jobs: {
    'pathfinding:shared:19': false,
    'pathfinding:legacy:19': true,
    'build-job:19': true,
    'build-draft:old': 'false'
  } }))
  assert.deepEqual(reopen(value).jobs, {
    'pathfinding:shared:19': false,
    'pathfinding:legacy:19': true,
    'build-job:19': true
  })
})

test('controller, account, world, and dimension are independently scoped without delimiter collisions', () => {
  const scope = ['https://controller.test', 1, 2, 'minecraft:overworld']
  const base = visibilityStorageKey(...scope)
  for (const [index, replacement] of [[0, 'https://other.test'], [1, 3], [2, 4], [3, 'minecraft:the_nether']]) {
    const other = [...scope]
    other[index] = replacement
    assert.notEqual(visibilityStorageKey(...other), base)
  }
  assert.notEqual(
    visibilityStorageKey('a:1', 2, 3, 'd'),
    visibilityStorageKey('a', 1, 2, '3:d')
  )
})
