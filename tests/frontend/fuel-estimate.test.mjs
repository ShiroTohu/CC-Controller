import test from 'node:test'
import assert from 'node:assert/strict'
import {FuelBurnEstimator,formatFuelTime} from '../../frontend/src/renderer/src/lib/fuelEstimate.ts'

test('estimates at the recent real-time fuel burn rate, not Minecraft tick speed',() => {
  const estimator=new FuelBurnEstimator()
  for(let i=0;i<=20;i++)estimator.observe(1000-i*10,i*1000)
  assert.equal(estimator.estimate(20000).seconds,80)
  assert.equal(formatFuelTime(estimator.estimate(20000)),'~2 min')
})
test('requires enough data and does not predict while idle or telemetry is stale',() => {
  const e=new FuelBurnEstimator();e.observe(100,0)
  assert.equal(e.estimate(0).state,'estimating')
  e.observe(100,5000);e.observe(100,11000);assert.equal(e.estimate(11000).state,'idle')
  assert.equal(e.estimate(22000).state,'stale')
})
test('refueling and resumed movement reset the previous estimate',() => {
  const e=new FuelBurnEstimator()
  for(let i=0;i<=20;i++)e.observe(1000-i*10,i*1000)
  assert.equal(e.estimate(20000).state,'ready')
  e.observe(2000,21000);assert.equal(e.estimate(21000).state,'estimating')
  for(let i=22;i<=40;i++)e.observe(2000,i*1000)
  e.observe(1990,41000);assert.equal(e.estimate(41000).state,'estimating')
  e.reset();assert.equal(e.estimate(41000).state,'estimating')
})
test('history stays bounded under fast telemetry and zero fuel is explicit',() => {
  const e=new FuelBurnEstimator()
  for(let i=0;i<10000;i++)e.observe(100000-i,i*25)
  assert.ok(e.samples.length<=62)
  assert.equal(e.estimate(9999*25).state,'ready')
  e.observe(0,300000);assert.equal(formatFuelTime(e.estimate(300000)),'Out of fuel')
})

test('a telemetry gap cannot become part of a new burn-rate estimate', () => {
  const e=new FuelBurnEstimator()
  for(let i=0;i<=20;i++)e.observe(1000-i*10,i*1000)
  e.observe(500,120000)
  assert.equal(e.estimate(120000).state,'estimating')
  e.observe(490,121000)
  assert.equal(e.estimate(121000).state,'estimating')
  for(let i=2;i<=11;i++)e.observe(500-i*10,120000+i*1000)
  assert.equal(e.estimate(131000).seconds,39)
})
