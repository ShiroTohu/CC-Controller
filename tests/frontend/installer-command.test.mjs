import assert from 'node:assert/strict'
import test from 'node:test'
import { defaultInstallerServer, turtleInstallerCommand } from '../../frontend/src/renderer/src/lib/installerCommand.ts'

test('installer defaults distinguish development frontend from controller API',()=>{
  assert.equal(defaultInstallerServer('http://localhost:5173/',true),'http://localhost:8000')
  assert.equal(defaultInstallerServer('http://192.168.1.20:5173/',true),'http://192.168.1.20:8000')
  assert.equal(defaultInstallerServer('https://controller.example/app',false),'https://controller.example')
  assert.equal(defaultInstallerServer('file:///app/index.html',false),'')
})
test('installer command includes matching download and configuration URLs without a key',()=>{
  assert.equal(turtleInstallerCommand('http://localhost:8000/'),'wget run http://localhost:8000/install.lua http://localhost:8000')
  assert.equal(turtleInstallerCommand('https://controller.example/cc/'),'wget run https://controller.example/cc/install.lua https://controller.example/cc')
  assert.equal(turtleInstallerCommand('http://[::1]:8000'),'wget run http://[::1]:8000/install.lua http://[::1]:8000')
})
test('installer rejects unsafe or secret-bearing command arguments',()=>{
  for(const value of ['', 'localhost:8000', 'file:///tmp/script', 'javascript:alert(1)', 'https://user:password@example.com', 'https://example.com/?key=secret','https://example.com/#secret','https://example.com/"bad','https://example.com/a b','https://example.com/\\bad','https://example.com/\nreboot'])
    assert.throws(()=>turtleInstallerCommand(value),undefined,value)
})
