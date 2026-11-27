import type { BlockData } from '../components/BlockData'

export const BLOCK_CHUNK_SIZE = 16
export type BlockChunks = Map<string, BlockData[]>

/** Unchanged chunk/material groups retain identity, so their GPU buffers stay untouched. */
export function groupBlockChunks(
  blocks: BlockData[],
  previous: BlockChunks = new Map()
): BlockChunks {
  const groups: BlockChunks = new Map()
  for (const block of blocks) {
    const key = `${Math.floor(block.x / BLOCK_CHUNK_SIZE)},${Math.floor(block.y / BLOCK_CHUNK_SIZE)},${Math.floor(block.z / BLOCK_CHUNK_SIZE)}:${block.name}`
    let group = groups.get(key)
    if (!group) {
      group = []
      groups.set(key, group)
    }
    group.push(block)
  }
  for (const [key, group] of groups) {
    const old = previous.get(key)
    if (old?.length === group.length && group.every((block, index) => block === old[index]))
      groups.set(key, old)
  }
  return groups
}

export function instanceCapacity(count: number): number {
  return 2 ** Math.ceil(Math.log2(Math.max(16, count)))
}
