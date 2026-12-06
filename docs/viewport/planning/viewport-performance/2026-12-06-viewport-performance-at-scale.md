# viewport-performance at scale

**Status: framed, 2026-12-06.** [Evidence standard](evidence-standard.md). Baseline source is `b80c47e`; existing timings and the user-reported Stonehill Castle figure are in [frontend performance](../../../frontend-performance.md).

## Product requirement

The mapped world and dimension fill in automatically, and fitting or zooming out shows the whole explored castle without visiting each area. Once visible, terrain remains visible while the next representation loads. Simpler distant textures are acceptable. Do not trade away recognizable walls, roofs, archways or openings, the see-through filter across the mapped world, stationary live updates, or precise inspection. Geometry simplification is a candidate gated by visual comparison; WebGPU is a candidate gated by a parity benchmark. Research, isolated experiments, and planning only.

## Units and research questions

Track mapped solids and known air, mapped/watched/resident/drawn sections, bytes per cell and per mesh attribute, response bytes and requests, first presented terrain, nearby readiness, whole-map mesh readiness, edit-to-presentation latency, average FPS, median/p95/p99 frame intervals, JavaScript heap, typed-array backing storage, and process memory. Report GPU allocations as requested buffer/texture bytes unless a GPU residency instrument is available. Compare matched camera/viewport/asset settings with filter off/on and updates idle/bursty. An update stream is described by writers, changed cells per second and sections touched, not just "several turtles."

| Question | Known input | Unknown to close |
| --- | --- | --- |
| 00. Which prior art transfers? | Greedy section meshes and revisioned reads are already in use. | Which texture/geometry, paging/cache, and backend patterns preserve the whole view? |
| 01. What costs scale? | A 38,400-solid, 75-section test measured watched-area timing; a 100,000-solid Node fixture measured state updates and section grouping outside the browser. | Whole-map timing and retained browser layers; filtering and stationary burst behavior. Treat Stonehill's reported ~3 GB as unclassified and use isolated reproducible data if the authenticated Stonehill session cannot be measured safely. |
| 02. What representation should be tried first? | HTTP sends versioned section records; the foreground builds picking and lighting structures for loaded data. | Packed equivalence, disk-cache tradeoffs, overview fidelity, and which callers require exact full-world data. |
| 03. What is a fair WebGPU test? | Three.js r181.1 via R3F's WebGL 2 renderer; custom terrain `onBeforeCompile`. | Real backend availability, a controlled comparison if possible, shader parity work and what remains unmeasured. |

## Scaling model

**INFERRED.** Current total content work grows with mapped sections `S`, solid records `B`, known-air positions `A`, and emitted vertices and indices `V/I`. Payload/cache plans must state which of these they change. The 75 watched sections are a priority window, not a cap on `S`. For a compact `16³` section, a dense 8-bit palette-index array is 4 KiB and a 16-bit array is 8 KiB before palette/property data, known-air/unknown encoding or wrappers. A sparse representation must be compared with dense allocation, not assumed cheaper. No extrapolated memory figure is a Stonehill baseline.

Use local signed research commits under `AGENTS.md`, without push, deployment, production mutation or implementation. One research round uses parallel tracks with at most three agents at a time; the lead owns isolated services and the browser profiling harness. Review the spec and the implementation plan separately.
