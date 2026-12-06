import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { setTimeout } from 'node:timers/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'

const frontend = new URL('../../frontend/', import.meta.url)
const require = createRequire(new URL('package.json', frontend))
const { build } = require('esbuild')
const entry = fileURLToPath(new URL('./probe-renderer.browser.mjs', import.meta.url))
const temp = await mkdtemp('/tmp/opencode/viewport-renderer-')
const seconds = 45
let browser

// Chrome DevTools Protocol over anonymous pipes; no listening port.
function connect(browser) {
  const pending = new Map()
  let lastId = 0
  let buffer = ''
  const end = (error) => {
    for (const { reject } of pending.values()) reject(error)
    pending.clear()
  }
  browser.once('error', end)
  browser.once('exit', (code, signal) => end(new Error(`Chromium exited: ${code ?? signal}`)))
  browser.stdio[4].setEncoding('utf8').on('data', (chunk) => {
    buffer += chunk
    let boundary
    while ((boundary = buffer.indexOf('\0')) !== -1) {
      const { id, result, error } = JSON.parse(buffer.slice(0, boundary))
      buffer = buffer.slice(boundary + 1)
      const request = pending.get(id)
      if (!request) continue
      pending.delete(id)
      if (error) request.reject(new Error(error.message))
      else request.resolve(result)
    }
  })
  return (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      const id = ++lastId
      pending.set(id, { resolve, reject })
      browser.stdio[3].write(`${JSON.stringify({ id, method, params, sessionId })}\0`, (error) => {
        if (error) {
          pending.delete(id)
          reject(error)
        }
      })
    })
}

try {
  const bundled = await build({
    entryPoints: [entry],
    nodePaths: [fileURLToPath(new URL('node_modules', frontend))],
    bundle: true,
    write: false,
    format: 'iife'
  })
  const html = join(temp, 'probe.html')
  const js = bundled.outputFiles[0].text.replace(/<\/script/gi, '<\\/script')
  await writeFile(html, `<!doctype html><meta charset=utf-8><body style="margin:0"><script>${js}</script>`)

  const chromium = process.env.CHROMIUM ?? 'chromium'
  browser = spawn(chromium, [
    '--headless',
    '--remote-debugging-pipe',
    `--user-data-dir=${join(temp, 'profile')}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--host-resolver-rules=MAP * ~NOTFOUND',
    '--window-size=640,360',
    'about:blank'
  ], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'], timeout: seconds * 1000 })
  const send = connect(browser)
  const { product } = await send('Browser.getVersion')
  const { gpu } = await send('SystemInfo.getInfo')
  const { targetId } = await send('Target.createTarget', { url: pathToFileURL(html).href })
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
  const evaluate = async (expression) => {
    const { result, exceptionDetails } = await send('Runtime.evaluate', {
      expression, awaitPromise: true, returnByValue: true
    }, sessionId)
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text)
    return result.value
  }
  for (let attempts = 0; !(await evaluate('typeof rendererProbe === "function"')); attempts++) {
    if (attempts === 30) throw new Error('File probe did not load')
    await setTimeout(50)
  }
  const result = await evaluate('rendererProbe()')
  const { webgl, webgl2, webgpu } = gpu.featureStatus
  console.log(JSON.stringify({
    date: new Date().toISOString(),
    browser: product,
    three: require('./node_modules/three/package.json').version,
    browserGpu: { webgl, webgl2, webgpu, glRenderer: gpu.auxAttributes?.glRenderer },
    ...result
  }, null, 2))
  if (!result.webgl2.verified) process.exitCode = 1
} finally {
  if (browser?.pid && browser.exitCode === null && browser.signalCode === null) {
    const exited = once(browser, 'exit')
    browser.kill()
    await exited
  }
  await rm(temp, { recursive: true, force: true })
}
