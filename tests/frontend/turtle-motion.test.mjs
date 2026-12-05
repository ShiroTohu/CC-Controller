import assert from 'node:assert/strict'
import {test} from 'node:test'
import {smoothTurtleAxis,turtleStepSeconds} from '../../frontend/src/renderer/src/lib/turtleMotion.ts'
function run(fps,seconds,tps=20){let value=0,velocity=0;const frames=Math.ceil(fps*seconds);for(let i=0;i<frames;i++)[value,velocity]=smoothTurtleAxis(value,velocity,1,seconds/frames,tps);return{value,velocity}}
test('tick speed defaults to 20 and sets an eight-tick movement pace',()=>{
 assert.equal(turtleStepSeconds(),.4);assert.equal(turtleStepSeconds(10),.8);assert.equal(turtleStepSeconds(40),.2)
 assert.equal(turtleStepSeconds(NaN),.4)
})
test('motion eases through intermediate positions, settles and is frame-rate independent',()=>{
 for(const fps of [30,60,144]){
  const mid=run(fps,.2),finish=run(fps,1)
  assert.ok(mid.value>.1&&mid.value<.9)
  assert.ok(Math.abs(mid.value-run(60,.2).value)<1e-10)
  assert.ok(Math.abs(finish.value-1)<.001)
 }
 assert.ok(run(60,.2,10).value<run(60,.2,20).value)
 assert.ok(run(60,.2,40).value>run(60,.2,20).value)
})
test('retargeting retains velocity instead of restarting sharp stop/start animations',()=>{
 let [value,velocity]=smoothTurtleAxis(0,0,1,.1,20)
 const before=velocity
 ;[value,velocity]=smoothTurtleAxis(value,velocity,2,1/144,20)
 assert.ok(velocity>before*.8&&value>0&&value<2)
 let last=value
 for(let i=0;i<120;i++){
  [value,velocity]=smoothTurtleAxis(value,velocity,2,1/60,20)
  assert.ok(value>=last&&value<=2);last=value
 }
 assert.ok(Math.abs(value-2)<.001)
 assert.deepEqual(smoothTurtleAxis(0,0,8,2,20),[8,0],'Hidden-tab backlog is not replayed')
})
