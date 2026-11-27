// Informational Node/V8 allocation benchmark, not a Firefox memory guarantee.
// node --expose-gc --experimental-strip-types tests/frontend/map-allocation-benchmark.mjs
import assert from 'node:assert/strict'
import { PerformanceObserver, performance } from 'node:perf_hooks'
import { initialWorld, worldBatchReducer } from '../../frontend/src/renderer/src/lib/worldState.ts'
import { terrainChunks } from '../../frontend/src/renderer/src/lib/terrainMeshing.ts'
assert.equal(typeof global.gc,'function','Run with --expose-gc')
const blocks=Array.from({length:100000},(_,i) => ({x:i%320,y:63,z:Math.floor(i/320),name:'stone',direction:null}))
let state={...initialWorld,blocks,ready:true}, chunks=terrainChunks(blocks)
let collections=0,gcMS=0,slowestMS=0
const observer=new PerformanceObserver(list => {for(const entry of list.getEntries()){collections++;gcMS+=entry.duration}})
observer.observe({entryTypes:['gc']})
global.gc();await new Promise(setImmediate)
const baseline=process.memoryUsage().heapUsed, start=performance.now()
let peak=baseline
for(let i=0;i<100;i++) {
  const begin=performance.now()
  state=worldBatchReducer(state,[{message:'block',data:{...blocks[1000],name:i%2?'stone':'dirt'}}])
  const next=terrainChunks(state.blocks,chunks)
  assert.ok([...next].filter(([id,chunk]) => chunks.get(id)!==chunk).length<=7)
  chunks=next
  slowestMS=Math.max(slowestMS,performance.now()-begin)
  peak=Math.max(peak,process.memoryUsage().heapUsed)
  await new Promise(setImmediate)
}
const elapsedMS=performance.now()-start
global.gc();await new Promise(setImmediate)
const mb=n => Math.round(n/1024/1024)
console.log(JSON.stringify({blocks:blocks.length,batches:100,changedCellsPerBatch:1,baselineHeapMB:mb(baseline),peakHeapMB:mb(peak),afterGCHeapMB:mb(process.memoryUsage().heapUsed),slowestBatchMS:Math.round(slowestMS),elapsedMS:Math.round(elapsedMS),collections,gcMS:Math.round(gcMS)},null,2))
observer.disconnect()
