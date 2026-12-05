import test from 'node:test'
import assert from 'node:assert/strict'
import {gpsSetupCommand} from '../../frontend/src/renderer/src/lib/installerCommand.ts'
test('GPS wizard command uses the selected reachable API endpoint',()=>{
 assert.equal(gpsSetupCommand('http://192.168.1.10:8000/'),'wget run http://192.168.1.10:8000/gps-setup.lua http://192.168.1.10:8000')
 assert.equal(gpsSetupCommand('https://controller.example'),'wget run https://controller.example/gps-setup.lua https://controller.example')
 for(const url of ['','file:///tmp/example','https://user:pass@example.com','https://example.com?a=b','https://example.com/"; reboot'])assert.throws(()=>gpsSetupCommand(url))
})
