import test from 'node:test'
import assert from 'node:assert/strict'
import {formatGameTime, chooseClockSource} from '../../frontend/src/renderer/src/lib/gameTime.ts'

test('in-game hours use lowercase 12-hour time including midnight and noon',()=>{
  for(const [hours,text] of [[0,'12:00 am'],[6,'6:00 am'],[12,'12:00 pm'],[12.5,'12:30 pm'],[23.999,'11:59 pm']]) assert.equal(formatGameTime(hours),text)
})

test('clock randomly chooses one fresh turtle and keeps it until unavailable',()=>{
  const now=100000
  const device={id:1,type:'turtle',online:true,game_time:6,game_time_observed_at:now-1000}
  const second={...device,id:2,game_time:12,game_time_observed_at:now}
  const forbiddenRandom=()=>{throw new Error('Valid source must not be reselected')}
  assert.equal(chooseClockSource([device,second],null,now,()=>0).id,1)
  assert.equal(chooseClockSource([device,second],null,now,()=>.99).id,2)
  assert.equal(chooseClockSource([device,second],1,now,forbiddenRandom).id,1)
  assert.equal(formatGameTime(chooseClockSource([device],1,now+20000).game_time),'6:00 am','Do not extrapolate on paused/slow servers')
  assert.equal(chooseClockSource([{...device,online:false},second],1,now).id,2)
  for(const changes of [{type:'computer'},{online:false},{game_time:undefined},{game_time:NaN},{game_time:24},{game_time:-1},{game_time_observed_at:undefined},{game_time_observed_at:NaN},{game_time_observed_at:now-30001},{game_time_observed_at:now+6000}]) assert.equal(chooseClockSource([{...device,...changes}],1,now),null)
  assert.equal(chooseClockSource([],1,now),null)
})
