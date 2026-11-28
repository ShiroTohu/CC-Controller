import test from 'node:test'
import assert from 'node:assert/strict'
import {formatGameTime, currentGameTime} from '../../frontend/src/renderer/src/lib/gameTime.ts'

test('in-game hours use lowercase 12-hour time including midnight and noon',()=>{
  for(const [hours,text] of [[0,'12:00 am'],[6,'6:00 am'],[12,'12:00 pm'],[12.5,'12:30 pm'],[23.999,'11:59 pm']]) assert.equal(formatGameTime(hours),text)
})

test('clock uses newest fresh online report without guessing tick speed',()=>{
  const now=100000
  const device={id:1,online:true,game_time:6,game_time_observed_at:now-1000}
  assert.equal(currentGameTime([device],'live',now),'6:00 am')
  assert.equal(currentGameTime([device],'live',now+20000),'6:00 am','Do not extrapolate on paused/slow servers')
  assert.equal(currentGameTime([device,{...device,id:2,game_time:12,game_time_observed_at:now}],'live',now),'12:00 pm')
  for(const status of ['connecting','syncing','reconnecting']) assert.equal(currentGameTime([device],status,now),null)
  for(const changes of [{online:false},{game_time:undefined},{game_time:NaN},{game_time:24},{game_time:-1},{game_time_observed_at:undefined},{game_time_observed_at:NaN},{game_time_observed_at:now-30001},{game_time_observed_at:now+6000}]) assert.equal(currentGameTime([{...device,...changes}],'live',now),null)
  assert.equal(currentGameTime([],'live',now),null)
})
