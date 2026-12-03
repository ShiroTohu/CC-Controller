import assert from 'node:assert/strict'
import test from 'node:test'
import { corridorApprovalError } from '../../frontend/src/renderer/src/lib/miningAccess.ts'

const cells = [
  { x: -1, y: 63, z: 0, block_type: 'minecraft:air' },
  { x: -2, y: 63, z: 0, block_type: 'minecraft:stone' }
]

test('corridor approval preserves the exact Keep exclusions', () => {
  assert.match(corridorApprovalError({ cells, dig_budget: 1 }, [{ x: -2, y: 63, z: 0 }]), /kept/)
  assert.equal(corridorApprovalError({ cells, dig_budget: 1 }, [{ x: -2, y: 64, z: 0 }]), '')
})

test('air and duplicate cells do not expand an access dig budget', () => {
  assert.match(corridorApprovalError({ cells, dig_budget: 2 }, []), /valid/)
  assert.match(corridorApprovalError({ cells: [...cells, cells[1]], dig_budget: 1 }, []), /valid/)
  assert.match(corridorApprovalError({ cells: [cells[0]], dig_budget: 1 }, []), /valid/)
})
