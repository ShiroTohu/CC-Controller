# A verified software WebGL2 baseline; native WebGPU and viewport parity still unmeasured

**Research pack file 03.** Written 2026-12-06 against [viewport-performance at scale](../2026-12-06-viewport-performance-at-scale.md), baseline `b80c47e`. Labels follow the [evidence standard](../evidence-standard.md).

**Headline. MEASURED.** The isolated Chromium fixture ran on Three.js `WebGLRenderer` with an actual WebGL2 context on ANGLE/SwiftShader at **60.00 FPS, 16.70 ms median, 16.70 ms p95, 16.80 ms p99** over 120 frame intervals. On the same launch, the WebGPU API returned no adapter for either the default request or the explicit fallback-adapter request. Three initialized its WebGL2 fallback, so there are no valid native WebGPU timings or backend-to-backend image comparisons. This resolves availability for this launch only; a native adapter and matched real-viewport parity are the next conditions for a comparison.

**What this file closes.** Framing §03 asks for real backend availability, a controlled comparison if possible, and shader parity work. The probe establishes one host/launch result and the source inventory identifies concrete porting and validation work. The renderer effect on Stonehill FPS and tail latency remains **UNMEASURED**.

## 0 Method, and what the numbers rest on

**MEASURED.** Standalone Chromium `156.0.8078.47` (Arch Linux; CDP reports `Chrome/156.0.8078.47`), Node `26.12.1`, Three `0.181.1`, 2026-12-06. [The launcher](../../../../../scripts/viewport/probe-renderer.mjs) used installed dependencies, one headless browser at a time and a fresh profile with an inline, offline `file://` scene. CDP used anonymous pipes and no listening port. The launcher removed its temporary profile and HTML. No app, service, account, stored world data, user browser profile, or GPU settings file was loaded or changed. The browser used default graphics configuration; the test's adapter options are local API calls. The retained run summary was written to `/tmp/opencode/viewport-renderer-default-final.json`, outside the repository.

**MEASURED.** [The fixture](../../../../../scripts/viewport/probe-renderer.browser.mjs) shares 144 opaque, unlit box meshes, four built-in materials, one 55° perspective camera, a deterministic indexed orbit, the 640×360 drawing buffer at DPR 1, no MSAA, sRGB output and no tone mapping. Both renderer requests use the high-performance preference. It has no app, atlas, world lighting, shadows, fade layer, tools or incoming edits. The cadence loop renders once per `requestAnimationFrame` in a visible document, after 24 warm-up renders. Readbacks occur only in the separate image checks. Positive control: three poses drew 144 calls apiece and changed 16.42% to 16.89% of pixels from the blank image. Negative controls: an empty scene returned uniform `[23,34,54,255]`, and an explicit `forceWebGL` run was correctly classified as WebGL2 despite the `WebGPURenderer` wrapper.

**INFERRED.** Verifying the context and renderer after `init()` is essential. A secure context, `navigator.gpu`, and `renderer.isWebGPURenderer` can all be present while the session renders through WebGL2. In the installed Three source, `WebGPURenderer` chooses `WebGLBackend` on WebGPU initialization failure; when a GPU adapter is available, the fixture passes a device from that same adapter into Three and requires both a `GPUCanvasContext` and `renderer.backend.isWebGPUBackend`. Record adapter identity and fallback status separately from API identity. This is also a distinct check from the static app inventory below.

### 0.1 The arithmetic, stated

**MEASURED.** FPS is `1000 × frame intervals / sum of interval milliseconds`. Median/p95/p99 use nearest rank, `ceil(p × n)`, on sorted callback-to-callback intervals. This samples browser frame cadence. It does not time GPU draws, confirm scan-out, or estimate uncapped render capacity. Image checks count pixels where at least one RGB channel differs by more than 2 of 255 and compute mean absolute RGB-channel error. If WebGPU renders, the fixture requires at most 0.5% such pixels and mean error ≤0.25 per pose before timing. There is no projection from these toy results to an app or a hardware renderer.

## 1 Measured backend and frame cadence

| Requested path | Actual backend and implementation | Average FPS | Median / p95 / p99 | Evidence |
| --- | --- | ---: | --- | --- |
| Three `WebGLRenderer` | `WebGL2RenderingContext`, `WebGL 2.0 (OpenGL ES 3.0 Chromium)`, ANGLE Vulkan on **software SwiftShader** | 60.00 | 16.70 / 16.70 / 16.80 ms | **MEASURED**, final standalone run at 07:31:46 UTC; 1 run, 120 intervals, 3 image poses |
| Three `WebGPURenderer` native request | Secure context and API present; default and forced-fallback adapter requests both returned `null`; Three actually initialized `WebGLBackend`, again **software SwiftShader** | N/A | N/A | **MEASURED** availability and automatic fallback, 1 attempt with two adapter requests plus Three initialization. **UNMEASURED** native WebGPU graphics and cadence |
| Three `WebGPURenderer`, `forceWebGL: true` | `WebGLBackend`, actual WebGL2 context, **software SwiftShader** | N/A | N/A | **MEASURED** fallback detection control, 1 attempt; intentionally untimed |
| Stonehill or equivalent app fixture on either native hardware renderer | No matched device run | N/A | N/A | **UNMEASURED** |

**MEASURED, lead rerun at 07:53:00 UTC** (`/tmp/opencode/viewport-renderer-lead-check.json`): the same probe verified software ANGLE/SwiftShader WebGL2 at 60.00 FPS and 16.70 / 16.80 / 16.80 ms median/p95/p99 (n = 1, 120 intervals). Both adapter requests again returned `null`; automatic and forced fallback used WebGL2. Reported independently from the earlier run.

## 2 What must match in the real viewport

**MEASURED, static.** The scope was the 173 tracked `.ts` and `.tsx` files under `frontend/src/renderer/src` at `b80c47e`; the runtime probe was reviewed separately. [Lockfile](../../../../../frontend/yarn.lock#L1562) resolves `@react-three/fiber` 9.4.0, target `three` 0.181.1, and packaged Electron 38.6.0. The viewport [Map Canvas](../../../../../frontend/src/renderer/src/components/Map.tsx#L1335) passes no custom `gl`, renders continuously while visible, and requests `shadows="percentage"` when enabled. Installed R3F 9.4.0 uses `new WebGLRenderer` for this path, defaults to antialiasing, alpha, high-performance preference, sRGB and ACES Filmic, and maps `percentage` to `PCFShadowMap`. Its async `gl` factory is a candidate integration point. The two-renderer toy sets its own simpler options and does not use R3F.

| Surface | Baseline evidence | Native WebGPU parity work |
| --- | --- | --- |
| Terrain atlas and materials | **MEASURED, static.** [Atlas](../../../../../frontend/src/renderer/src/lib/terrainAtlas.ts#L195) is a nearest/no-mipmap sRGB `CanvasTexture`, `flipY=false`, with 32 px tiles and padded stride 34. [The single GLSL `onBeforeCompile` hook](../../../../../frontend/src/renderer/src/lib/terrainAtlas.ts#L221) repeats `blockUV` with `fract`, selects `blockTile`, preserves vertex color for tile zero and replaces RGB with texel RGB otherwise. It multiplies alpha, discards clear texels and picks/interpolates animated fluid frames. [Mesh attributes and groups](../../../../../frontend/src/renderer/src/components/Block.tsx#L246) include RGBA colors, indexed opaque/blended geometry, shadow flags, and normalized light attributes. | **INFERRED.** Use a node material/TSL equivalent, not the WebGL hook. Verify orientation, seams, unsupported pack tiles, texture alpha/color, packed attribute interpretations, fluid ticks and geometry groups at frozen poses. |
| World lighting and shadows | **MEASURED, static.** [Lighting](../../../../../frontend/src/renderer/src/components/ViewportLighting.tsx#L75) uses ambient, optional hemisphere, sun/moon directional light following camera focus, distance fog or haze, and a 2048×2048 directional shadow map with explicit projection, biases and radius. [Atlas hook](../../../../../frontend/src/renderer/src/lib/terrainAtlas.ts#L237) gates light terms by per-vertex skylight, applies cave fill and adds warm block emission. [Custom depth material](../../../../../frontend/src/renderer/src/components/Block.tsx#L173) uses RGBA depth packing; its shader rejects `shadowCaster < 0.5` or alpha `< 0.5`, with static atlas sampling in the shadow pass. | **INFERRED.** Port the lighting terms and shadow caster rule separately. An emissive node is a candidate for block light, while cave shading requires equivalent treatment of direct and indirect terms. Prototype the shadow-pass node and verify cutout, non-casting materials, receiver depth, bias and PCF behavior against actual images; matching the shadow setting name is insufficient. |
| Whole-map see-through and transparent textures | **MEASURED, static.** [Filter partition](../../../../../frontend/src/renderer/src/lib/blockTypeFilter.ts#L19) keeps selected types solid and fades other blocks and manually faded cells. [Terrain layer](../../../../../frontend/src/renderer/src/components/Block.tsx#L95) mounts a separate faded layer at opacity `0.1`, with depth writes and shadows disabled; solid blended-atlas geometry also disables depth writes. Only the selected/solid terrain is pickable. [Water tint](../../../../../frontend/src/renderer/src/components/ViewportWaterTint.tsx#L23) is a CPU lookup and DOM attribute. | **INFERRED.** Verify opaque depth, cutouts, layered blend order, faded/non-faded occlusion and pick transitions both near and across the complete map. Keep the partition and data unchanged for the renderer benchmark. |
| Other custom GLSL | **MEASURED, static.** Four `<shaderMaterial>` sites: [ground grid](../../../../../frontend/src/renderer/src/components/WorldGrid.tsx#L104), [sky dome and stars](../../../../../frontend/src/renderer/src/components/ViewportSkybox.tsx#L143), and [mining hatch](../../../../../frontend/src/renderer/src/components/MiningViewportOverlay.tsx#L89). They rely on derivative-based grid lines, custom sky depth/projection and color, `gl_PointSize`, or `gl_FragCoord` hatch phase. | **INFERRED.** Port or reproduce these effects before full-scene comparison. Test orthographic sky, celestial sprites and stars at the same clock, and mining pattern orientation and animation at fixed DPR. On WebGPU, test a points node or instanced quads for square stars rather than relying on custom GLSL point size. |
| Picking, visibility, readback | **MEASURED, static.** [Picking](../../../../../frontend/src/renderer/src/lib/blockPicking.ts#L27) is CPU raycasting against visible terrain/turtles with merged-face voxel lookup and an optional world-space face normal. [Camera rays](../../../../../frontend/src/renderer/src/lib/cameraRay.ts#L3) adjust the orthographic ray origin. Bounded API-name search found two Canvas2D `getImageData` calls for atlas assembly and no calls to `readRenderTargetPixels`, `readPixels` or `mapAsync` in the app source scope. The same expression found readback calls in installed Three as a known positive. | **INFERRED.** There is no identified GPU-picking readback to migrate. Preserve exact coordinate, face normal and selection behavior. Audit app clip-space assumptions: [viewport counts](../../../../../frontend/src/renderer/src/lib/viewportStatistics.ts#L11) omit the coordinate system in frustum extraction; [rectangle selection](../../../../../frontend/src/renderer/src/lib/rectangleSelection.ts#L43) and [mining projection](../../../../../frontend/src/renderer/src/lib/miningViewport.ts#L75) use symmetric Z tests. |

**MEASURED, CPU-only check.** With one synthetic turtle between the camera and its near plane (`z=-0.75`, near `1`, WebGPU coordinate system), Three reports projected NDC Z `-0.3367003`. The default frustum accepted the point; the WebGPU-coordinate frustum rejected it. The unchanged app selection returned turtle ID `1` and its statistics reported one turtle/24 vertices. Reproduction in §6 uses no browser or GPU. **INFERRED:** native WebGPU can expose this mismatch when Three switches the camera's Z convention; repeat with both perspective and orthographic cameras in the real viewport, including the mining tools.

## 3 What could not be measured, and the real-device gate

1. **UNMEASURED: hardware availability and baseline.** On target devices, capture browser/Electron build, OS, adapter and driver, refresh rate and power mode per run. Require a working `WebGL2RenderingContext` and confirm the WebGL driver; for WebGPU require the initialized WebGPU backend flag, `GPUCanvasContext`, and identity for the adapter that created the device. Use at least one intended discrete desktop and one integrated or minimum-class device, in target browser and packaged Electron where applicable. Keep fallback and unknown-adapter samples in separate rows; neither can count as a hardware WebGPU paired run.
2. **UNMEASURED: visual and functional parity.** Use an authorized frozen Stonehill snapshot or a named isolated reproducible fixture with disconnected production integrations. Fix the resource pack hash, cell/revision manifest, mesh inputs and groups, CSS/drawing-buffer sizes and DPR, projection, anti-aliasing, color space/tone mapping, light preset, shadow settings, selected types and camera transforms. Use identical pose/clock checkpoints for overview, near/detail, cave, night sky, shadows on/off, fluids and layered transparency, plus perspective and orthographic tools. Require zero discrepancies in expected section presence, marked silhouette/gap/caster probes, filter count and selected/faded visibility, voxel/face IDs and turtle/mining selection. Capture same-pose images and review side-by-side/difference views at those checkpoints; define any edge/rounding tolerance before the runs. Treat feature omissions, blank/incorrect shadows, shader errors, wrong picks and visible terrain dropped before a replacement as failing parity.
3. **UNMEASURED: renderer-attributable FPS and tails.** After parity, replay the same time-indexed camera path with filter off/on crossed with updates idle/bursty. Include a stationary phase in the burst replay and report writers, changed cells per second, touched sections, order and timestamps, plus edit-to-presentation latency and visible/resident section counts. Keep world, mesh algorithm, residency, assets and update logic fixed. Alternate paired backend order across at least six proposed runs per device and scenario; reset to the same snapshot, use the same fixed warm-up and scoring windows, and retain per-run FPS/median/p95/p99 plus interval counts and raw traces. Proposed starting windows: 15 s warm-up, 60 s scored, longer matched windows if a run lacks enough samples to characterize p99. Score cold initialization/pipeline work separately. Disable screenshot/readback work during cadence capture and record visibility, load and refresh caps. Compare matched per-run differences and their spread; if both are refresh-capped, capture main-thread and GPU pass evidence before claiming headroom. The HUD's [rounded FPS sampler](../../../../../frontend/src/renderer/src/components/ViewportStatistics.tsx#L35) cannot supply percentiles.

**INFERRED.** Continue WebGPU only as a separate, parity-gated renderer investigation. Moving shader work across backends has no direct effect on HTTP volume, CPU terrain meshing, retained block/picking data, or the unclassified Stonehill RAM report. Draw submission overhead, fragment/pass cost, and pipeline stalls can change, and neither the software cadence nor a software-to-hardware comparison would settle which dominates. Judge the renderer on repeatable paired improvement in the motivating scenario after passing parity, with no repeatable regressions in FPS, tail latency or stationary edit progress; the acceptable improvement threshold is still a decision.

## 4 A status contradiction, recorded

**MEASURED.** Chromium's browser-wide startup `SystemInfo.getInfo` put `webgl` and `webgpu` at `unavailable_software`; a real `WebGL2RenderingContext` then drew the expected 144-call scene through ANGLE/SwiftShader. The two observations are retained. For the specific page, the working context and pixels settle whether software GL rendered. The WebGPU negative is based on adapter results and the actual fallback context, so neither status string establishes native WebGPU availability on a different launch or device.

## 5 Failed and discarded runs

| Run | Observation and disposition |
| --- | --- |
| 07:30:14 UTC, initial control | WebGL2 context and 144 draws at each pose, but the initial `>20%` non-background coverage threshold rejected the 16.42% to 16.89% fixture. No timings or WebGPU attempt were made. A bare pass/fail would have implied GL was unavailable. Corrected the toy control to require `>10%` plus the known background and nonzero draws. |
| 07:30:31 UTC, corrected early run | Direct software WebGL2 passed at 60.00 FPS, 16.70 / 16.80 / 16.80 ms over 120 intervals. The WebGPU default adapter was `null` and Three picked software WebGL2; the explicit fallback-adapter API check was added afterwards. Kept as corroboration, not pooled with the final run. |
| 07:31:46 UTC, native WebGPU leg | The final run also tested an explicit fallback-adapter request; it returned `null`. Three's automatic software WebGL2 fallback was correctly untimed. Treating that wrapper as WebGPU would have produced a mislabeled A/B run. No GPU flags or alternative host settings were tried. |

## 6 Reproducing this

Run from the repository root on an authorized standalone Chromium target with preinstalled frontend dependencies, Node and `/tmp/opencode`. `CHROMIUM` optionally names the local Chromium binary. Output is JSON; the temporary browser and local page are cleaned up on exit. A failed WebGL2 positive exits nonzero; an unavailable native WebGPU leg is explicitly reported in JSON and does not fail the WebGL2 control.

```sh
chromium --version
node --version
node scripts/viewport/probe-renderer.mjs
```

Static controls and exact-name search:

```sh
git ls-tree -r --name-only b80c47e frontend/src/renderer/src | grep -Ec '\.(ts|tsx)$'
git grep -niE 'onBeforeCompile|<shaderMaterial|RawShaderMaterial|readRenderTargetPixels(Async)?|readPixels|mapAsync|getImageData|customDepthMaterial|customDistanceMaterial' b80c47e -- ':(glob)frontend/src/renderer/src/**/*.ts' ':(glob)frontend/src/renderer/src/**/*.tsx'
rg -n 'readRenderTargetPixels(Async)?|readPixels|mapAsync' frontend/node_modules/three/src/renderers/{WebGLRenderer.js,common/Renderer.js,webgpu/utils/WebGPUTextureUtils.js}
rg -n 'new THREE.WebGLRenderer|async.*glConfig|await glConfig|percentage:|ACESFilmic|SRGBColorSpace' frontend/node_modules/@react-three/fiber/dist/*esm.js
```

CPU projection and selection edge case:

```sh
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --input-type=module <<'JS'
import { BoxGeometry, Frustum, Group, Mesh, MeshBasicMaterial, PerspectiveCamera, Vector3, WebGPUCoordinateSystem } from './frontend/node_modules/three/build/three.module.js'
import { rectangleDeviceIds } from './frontend/src/renderer/src/lib/rectangleSelection.ts'
import { countViewportGeometry } from './frontend/src/renderer/src/lib/viewportStatistics.ts'
const camera = new PerspectiveCamera(75, 1, 1, 100)
camera.coordinateSystem = WebGPUCoordinateSystem
camera.updateProjectionMatrix()
const point = new Vector3(0, 0, -0.75)
const turtle = new Group()
turtle.userData.viewportKind = 'turtle'
turtle.position.copy(point)
turtle.add(new Mesh(new BoxGeometry(0.1, 0.1, 0.1), new MeshBasicMaterial()))
console.log({
  ndcZ: point.clone().project(camera).z,
  defaultFrustum: new Frustum().setFromProjectionMatrix(camera.projectionMatrix).containsPoint(point),
  webgpuFrustum: new Frustum().setFromProjectionMatrix(camera.projectionMatrix, camera.coordinateSystem).containsPoint(point),
  rectangle: rectangleDeviceIds([{ id: 1, type: 'turtle', x: 0, y: 0, z: -0.75 }], camera,
    { left: 0, top: 0, width: 100, height: 100 }, { left: 0, top: 0, right: 100, bottom: 100 }),
  statistics: countViewportGeometry(turtle, camera)
})
JS
```

## 7 Related

[Frontend performance: WebGL 2 versus WebGPU](../../../../frontend-performance.md#webgl-2-versus-webgpu) defines the paired Stonehill workload. [Terrain meshing](../../../../terrain-meshing.md) describes the existing geometry. Dependency source was read locally on 2026-12-06 at exact installed versions; corresponding upstream Three r181 source references are [WebGPURenderer fallback](https://github.com/mrdoob/three.js/blob/r181/src/renderers/webgpu/WebGPURenderer.js), [WebGL-only Material customization](https://github.com/mrdoob/three.js/blob/r181/src/materials/Material.js), [node materials and shadow hooks](https://github.com/mrdoob/three.js/blob/r181/src/materials/nodes/NodeMaterial.js), and [renderer camera coordinate-system switch](https://github.com/mrdoob/three.js/blob/r181/src/renderers/common/Renderer.js).
