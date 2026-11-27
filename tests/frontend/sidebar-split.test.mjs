import test from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_EXPLORER_RATIO, fitSidebarSplit, parseSidebarSplit } from '../../frontend/src/renderer/src/lib/sidebarSplit.ts'

test('explorer defaults to one quarter of usable sidebar height', () => {
  const fit = fitSidebarSplit(DEFAULT_EXPLORER_RATIO, 800)
  assert.equal(fit.explorer / fit.available, .25)
  assert.equal(fit.diagnostics / fit.available, .75)
  assert.equal(fit.explorer + fit.diagnostics + 6, 800)
})

test('stored split validates percentages and falls back safely', () => {
  assert.equal(parseSidebarSplit('0.4'), .4)
  for(const raw of [null,'null','bad','{}','"0.5"','0','1','-1','2']) {
    assert.equal(parseSidebarSplit(raw), .25)
  }
})

test('dragging is bounded so both panels stay available', () => {
  const smallest = fitSidebarSplit(-100,800), largest = fitSidebarSplit(100,800)
  assert.equal(smallest.explorer,48)
  assert.equal(largest.diagnostics,64)
})

test('preferred split scales with resizing and remains valid in small sidebars', () => {
  for(const height of [0,10,100,300,800]) {
    const fit = fitSidebarSplit(.25,height)
    assert.ok(fit.explorer>=0 && fit.diagnostics>=0)
    assert.equal(fit.explorer+fit.diagnostics,Math.max(0,height-6))
    if(fit.available) assert.equal(fit.explorer/fit.available,.25)
  }
  assert.equal(fitSidebarSplit(.4,800).explorer/794,.4)
})
