import assert from 'node:assert/strict'
import { test } from 'node:test'
import { normalizeApiServer, readApiServer, API_SERVER_STORAGE_KEY } from '../../frontend/src/renderer/src/lib/apiServer.ts'

test('API addresses normalize origins, optional API suffix, IPv4/IPv6 and default website', () => {
 const page='https://frontend.example/login'
 assert.equal(normalizeApiServer(' api.example:8443/api/v1/ ',page),'https://api.example:8443')
 assert.equal(normalizeApiServer('https://frontend.example/',page),'')
 assert.equal(normalizeApiServer('',page),'')
 assert.equal(normalizeApiServer('http://192.168.1.4:8000','http://localhost:5173'),'http://192.168.1.4:8000')
 assert.equal(normalizeApiServer('https://[2001:db8::1]:8443',page),'https://[2001:db8::1]:8443')
})
test('API addresses reject credentials, paths, scripts and HTTPS downgrade', () => {
 for (const address of ['javascript:alert(1)','ftp://api.example','https://a:b@api.example','https://api.example/other','https://api.example?secret=x','https://api.example/#secret','http://api.example']) {
  assert.throws(()=>normalizeApiServer(address,'https://frontend.example'))
 }
})
test('API preferences tolerate corrupt/blocked storage without saving any credentials', () => {
 assert.equal(readApiServer({getItem(key){assert.equal(key,API_SERVER_STORAGE_KEY);return 'https://api.example/api/v1'}},'https://frontend.example'),'https://api.example')
 assert.equal(readApiServer({getItem(){throw new Error('blocked')}},'https://frontend.example'),'')
 assert.equal(readApiServer({getItem(){return 'https://user:password@api.example'}},'https://frontend.example'),'')
})
