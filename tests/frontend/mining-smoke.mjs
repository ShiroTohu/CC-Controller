// Run with a Vite web server and Chromium with --remote-debugging-port=19222.
import assert from "node:assert/strict";

const web = process.env.SMOKE_WEB || "http://127.0.0.1:15173";
const debuggerUrl = process.env.SMOKE_DEBUGGER || "http://127.0.0.1:19222";

function installFixture() {
  document.cookie = "cc_csrf=mining-smoke-session; path=/";
  if (!sessionStorage.getItem("mining-fixture-initialized")) {
    localStorage.removeItem(`mining-drafts:${JSON.stringify([
      location.origin, "1", "4", "minecraft:overworld",
    ])}`);
    sessionStorage.setItem("mining-fixture-initialized", "true");
  }
  const point = { x: 0, y: 63, z: 0 };
  const turtle = {
    id: 7,
    type: "turtle",
    label: "Boreal",
    ...point,
    online: true,
    owner_id: 1,
    fuel: 128,
    inventory: {},
    equipped: {
      left: "minecraft:diamond_pickaxe",
      right: "mod:chunk_loader",
    },
    equipment_locks: { left: false, right: true },
  };
  const blocks = [
    { x: 18, y: 63, z: -18, name: "minecraft:stone" },
    { x: 29, y: 63, z: -18, name: "minecraft:dirt" },
  ];
  const account = {
    id: 1,
    username: "miner",
    org_id: 1,
    role: "owner",
    organisation: {
      id: 1,
      name: "Mining test",
      share_map: false,
      share_turtles: false,
      share_control: false,
    },
    worlds: [{ id: 4, name: "Test world" }],
  };
  window.WebSocket = class {
    static OPEN = 1;
    readyState = 1;
    constructor() {
      window.moveMiningTurtle = (x) => {
        turtle.x = x;
        this.onmessage?.({
          data: JSON.stringify({ message: "computer", data: turtle }),
        });
      };
      queueMicrotask(() => {
        this.onopen?.();
        this.onmessage?.({
          data: JSON.stringify({
            message: "snapshot",
            data: {
              blocks,
              computers: [
                turtle,
                { ...turtle, id: 8, label: "Oriel", y: 70, online: false },
                {
                  ...turtle,
                  id: 9,
                  label: "Scout",
                  x: 3,
                  program_status: "idle",
                  equipped: { left: "advancedperipherals:geo_scanner" },
                },
              ],
              logs: [],
            },
          }),
        });
      });
    }
    close() {}
  };
  const fetchAsset = window.fetch.bind(window);
  window.fetch = async (input, options) => {
    const url = new URL(input, location.href);
    if (!url.pathname.startsWith("/api/v1/")) return fetchAsset(input, options);
    const route = url.pathname.slice("/api/v1".length);
    if (route === "/auth/me") return Response.json(account);
    if (route === "/auth/options") return Response.json({});
    if (!route.startsWith("/mining")) return Response.json([]);

    const requests = JSON.parse(
      sessionStorage.getItem("mining-requests") || "[]",
    );
    const body = options?.body && JSON.parse(options.body);
    requests.push({
      route,
      query: Object.fromEntries(url.searchParams),
      body,
      csrf: options?.headers?.["X-CSRF-Token"],
    });
    sessionStorage.setItem("mining-requests", JSON.stringify(requests));
    const saved = JSON.parse(sessionStorage.getItem("mining-jobs") || "[]");
    if (window.staleMiningReads && !body && (route === "/mining/jobs" || route === "/mining/turtles")) {
      await new Promise((resolve) => { window.staleMiningReads[route] = resolve; });
      return Response.json({}, { status: 401 });
    }
    if (route === "/mining/turtles")
      return Response.json([
        { computer_id: 7, ready: true, reason: null },
        { computer_id: 8, ready: false, reason: "Controller update required" },
        ...(sessionStorage.getItem("batch-assignment")
          ? [{ computer_id: 9, ready: true, reason: null }]
          : []),
      ]);
    if (route === "/mining/jobs" && !body) return Response.json(saved);
    const regionJob = saved.find(({ id }) => route === `/mining/jobs/${id}/region`);
    if (regionJob) {
      if (regionJob.id === 202)
        await new Promise((resolve) => { window.finishJobRegion = resolve; });
      return Response.json({ runs: [{ y: 62, z: 0, min_x: 3, max_x: 5 }] });
    }
    if (route === "/mining/access-preview") {
      if (sessionStorage.getItem("batch-assignment"))
        return Response.json({
          air_only: { ore_targets: 1, moves: 12, host_rock_digs: 0 },
          with_corridor: null,
          corridor: null,
        });
      const previews = requests.filter((request) => request.route === route);
      if (previews.length === 1)
        await new Promise((resolve) => {
          window.finishStaleAccess = resolve;
        });
      return Response.json({
        air_only: { ore_targets: 2, moves: 15, host_rock_digs: 0 },
        with_corridor: { ore_targets: 3, moves: 8, host_rock_digs: 1 },
        corridor: {
          cells: [
            { x: 1, y: 63, z: 0, block_type: "minecraft:air" },
            {
              x: 2,
              y: 63,
              z: 0,
              block_type:
                previews.length === 1
                  ? "minecraft:deepslate"
                  : "minecraft:stone",
            },
          ],
          dig_budget: 1,
        },
      });
    }
    if (route === "/mining/search/scan") {
      const scans = requests.filter((request) => request.route === route);
      if (scans.length === 1)
        return Response.json(
          { detail: "Scanner cooling down: 2 seconds remaining" },
          { status: 429 },
        );
      sessionStorage.setItem("scouted", "true");
      return Response.json({
        source: "geo_scanner",
        surveyed_cells: 5,
        observed_ore: 3,
        radius: 8,
        center: { x: 3, y: 63, z: 0 },
      });
    }
    if (route === "/mining/search") {
      const calls = requests.filter((request) => request.route === route).length;
      const base = {
        volume: 9,
        observed_cells: 0,
        unobserved_cells: 9,
        source: "map_observations",
        revision: "map revision/1",
      };
      if (calls === 1) {
        await new Promise((resolve) => {
          window.finishStaleSearch = resolve;
        });
        return Response.json({
          ...base,
          revision: "old",
          source: "Stale Search source",
          status: "not_surveyed",
          veins: [],
          next_page: null,
        });
      }
      if (!sessionStorage.getItem("scouted"))
        return Response.json(
          calls === 2
            ? { ...base, status: "not_surveyed", veins: [], next_page: null }
            : {
                ...base,
                observed_cells: 2,
                unobserved_cells: 7,
                status: "no_ore_observed",
                veins: [],
                next_page: null,
              },
        );
      const page = Number(url.searchParams.get("page"));
      const changed = sessionStorage.getItem("changed-search-observations");
      if (page === 1 && !changed) {
        sessionStorage.setItem("changed-search-observations", "1");
        return Response.json(
          { detail: "Search observations changed" },
          { status: 409 },
        );
      }
      const revision = changed ? "map revision/2" : base.revision;
      if (page > 0 && url.searchParams.get("revision") !== revision)
        return Response.json(
          { detail: "Wrong Search revision" },
          { status: 409 },
        );
      const anchor =
        page === 0 ? { x: -3, y: -5, z: -3 } : { x: 1, y: -5, z: 1 };
      const block_type = "minecraft:iron_ore";
      return Response.json({
        ...base,
        revision,
        observed_cells: 5,
        unobserved_cells: 4,
        status: "ore_observed",
        veins: [
          {
            anchor,
            block_type,
            fragment: {
              vein_anchor: { x: -3, y: -5, z: -3 },
              index: page + 1,
              count: 2,
            },
            blocks:
              page === 0
                ? [
                    { ...anchor, block_type },
                    { ...anchor, x: -2, block_type },
                  ]
                : [{ ...anchor, block_type }],
          },
        ],
        next_page: page === 0 ? 1 : null,
      });
    }
    if (route === "/mining/quarry/entry") {
      const previews = requests.filter(
        (request) => request.route === route,
      ).length;
      if (previews === 1)
        return Response.json(
          { detail: "Map preview temporarily unavailable" },
          { status: 503 },
        );
      if (previews === 2)
        return Response.json({
          entry: null,
          reason: "No mapped air approach to this layer",
        });
      if (previews === 3) {
        await new Promise((resolve) => {
          window.finishStaleQuarryEntry = resolve;
        });
        return Response.json({
          entry: { x: -10, y: -5, z: -12 },
          reason: null,
        });
      }
      if (previews === 4) {
        await new Promise((resolve) => {
          window.finishCurrentQuarryEntry = resolve;
        });
      }
      return Response.json({
        entry: { x: -15, y: body.plan.runs.at(-1).y, z: -12 },
        reason: null,
      });
    }
    if (route === "/mining/jobs" || route === "/mining/quarry/jobs") {
      if (
        route === "/mining/quarry/jobs" &&
        requests.filter((request) => request.route === route).length === 1
      )
        return Response.json(
          { detail: "A Mine readiness check is already pending" },
          { status: 409 },
        );
      const job = {
        id: Math.max(100, ...saved.map((row) => row.id)) + 1,
        ...(route === "/mining/quarry/jobs" ? { kind: "quarry" } : {}),
        computer_id: body.computer_id,
        home: body.expected_home,
        status: "paused",
        reason: "Not started",
        total: 5,
        mined: 0,
        skipped: 0,
      };
      sessionStorage.setItem("mining-jobs", JSON.stringify([...saved, job]));
      return Response.json(job);
    }
    const recoveryJob = saved.find(
      (row) => route === `/mining/jobs/${row.id}/reconcile`,
    );
    if (recoveryJob) {
      if (!sessionStorage.getItem("uncertain-mining-action"))
        return Response.json(
          { detail: "No uncertain Mine action to resolve" },
          { status: 409 },
        );
      if (!body) {
        if (recoveryJob.status === "paused")
          await new Promise((resolve) => {
            window.finishPausedRecovery = resolve;
          });
        return Response.json({
          job_token: "a".repeat(32),
          action_token: null,
          sequence: 23,
          kind: "dig",
          target: { x: -5, y: 63, z: 2 },
          evidence: {
            rechecked: false,
            observed: "minecraft:gold_ore",
            ...JSON.parse(
              sessionStorage.getItem("recovery-observation") || "{}",
            ),
            hidden: "do not render raw recovery evidence",
          },
        });
      }
      if (!sessionStorage.getItem("recovery-quiescent")) {
        sessionStorage.setItem("recovery-quiescent", "true");
        return Response.json(
          {
            detail:
              "The updated controller must be quiescent to resolve an action",
          },
          { status: 409 },
        );
      }
      recoveryJob.status =
        recoveryJob.status === "cancelling" ? "cancelled" : "paused";
      recoveryJob.reason =
        "Cancelled after operator resolved the outstanding action";
      sessionStorage.removeItem("uncertain-mining-action");
      sessionStorage.setItem("mining-jobs", JSON.stringify(saved));
      return Response.json(recoveryJob);
    }
    const job = saved.find((row) => route === `/mining/jobs/${row.id}/control`);
    if (sessionStorage.getItem("batch-assignment") && job?.computer_id === 7 && body.action === "resume")
      return Response.json({ detail: "Fixture turtle lost readiness before starting" }, { status: 409 });
    if (job?.id === 201 && body.action === "pause") {
      (window.bulkPauseTimes ??= []).push(Date.now());
      if (window.bulkPauseTimes.length === 1)
        return Response.json({ detail: "Rate limit exceeded" }, { status: 429, headers: { "Retry-After": "1" } });
      await new Promise((resolve) => { window.finishBulkPause = resolve; });
    }
    if (job?.id === 201 && body.action === "cancel") {
      if (window.limitBulkCancel)
        return Response.json({ detail: "Rate limit exceeded" }, { status: 429, headers: { "Retry-After": "60" } });
      await new Promise((resolve) => { window.finishBulkCancel = resolve; });
      return Response.json({ detail: "Rate limit exceeded" }, { status: 429, headers: { "Retry-After": "1" } });
    }
    if (job?.id === 202 && body.action === "pause")
      return Response.json({ detail: "Fixture turtle busy" }, { status: 409 });
    if (
      body.action === "resume" &&
      !sessionStorage.getItem("mining-start-failed")
    ) {
      sessionStorage.setItem("mining-start-failed", "true");
      return Response.json({ detail: "Gear check pending" }, { status: 409 });
    }
    job.status = { resume: "running", pause: "paused", cancel: "cancelled" }[
      body.action
    ];
    job.reason = "";
    if (
      body.action === "cancel" &&
      sessionStorage.getItem("uncertain-mining-action")
    ) {
      job.status = "cancelling";
      job.reason = "Waiting for the uncertain action to be resolved";
    }
    sessionStorage.setItem("mining-jobs", JSON.stringify(saved));
    return Response.json(job);
  };
}

const tab = await (
  await fetch(`${debuggerUrl}/json/new?about:blank`, { method: "PUT" })
).json();
const socket = new WebSocket(tab.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  socket.onopen = resolve;
  socket.onerror = reject;
});
let nextId = 0;
const pending = new Map();
let onLoad;
socket.onmessage = ({ data }) => {
  const response = JSON.parse(data);
  if (response.method === "Page.loadEventFired") onLoad?.();
  const handler = pending.get(response.id);
  if (!handler) return;
  pending.delete(response.id);
  clearTimeout(handler.timer);
  const error =
    response.error?.message ||
    response.result?.exceptionDetails?.exception?.description;
  if (error) handler.reject(new Error(error));
  else handler.resolve(response.result);
};
function send(method, params = {}) {
  const id = ++nextId;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`CDP timeout: ${method}`));
    }, 20_000);
    pending.set(id, { resolve, reject, timer });
    socket.send(JSON.stringify({ id, method, params }));
  });
}
async function evaluate(expression, awaitPromise = false) {
  const { result, exceptionDetails } = await send("Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise,
  }).catch((cause) => {
    throw new Error(`Browser evaluation failed: ${expression}`, { cause });
  });
  if (awaitPromise && exceptionDetails) throw new Error(result.description);
  return result.value;
}
async function loadPage(method, params) {
  const loaded = new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error("Page did not finish loading")),
      15000,
    );
    onLoad = () => {
      onLoad = undefined;
      clearTimeout(timer);
      resolve();
    };
  });
  await send(method, params);
  await loaded;
}
const wait = (condition) =>
  evaluate(
    `new Promise((resolve, reject) => {
  const timer = setTimeout(() => { clearInterval(check); reject(new Error(${JSON.stringify(`Missing: ${condition}`)})) }, 12000);
  const check = setInterval(() => {
    if (${condition}) { clearTimeout(timer); clearInterval(check); resolve(true) }
  }, 50);
})`,
    true,
  );
const text = (value) =>
  wait(`document.body.innerText.includes(${JSON.stringify(value)})`);
const btn = (label, root = "document") =>
  `[...${root}.querySelectorAll('button')].find((button) => button.offsetHeight > 0 && (button.getAttribute('aria-label') || button.textContent.trim()) === ${JSON.stringify(label)})`;
const click = async (label, root) => {
  const button = btn(label, root);
  try {
    await wait(
      `${button} && !${button}.disabled && ${button}.getAttribute('aria-disabled') !== 'true'`,
    );
  } catch (cause) {
    throw new Error(`Could not click ${label}`, { cause });
  }
  await evaluate(`${button}.click()`);
};
const field = (label, value, tag = "input", root = "document") =>
  evaluate(`(() => {
  const element = [...${root}.querySelectorAll('label')].find(label => label.offsetHeight > 0 &&
    [...label.childNodes].filter(node => node.nodeType === Node.TEXT_NODE)
      .map(node => node.textContent).join('').trim() === ${JSON.stringify(label)}
  ).querySelector(${JSON.stringify(tag)});
  const prototype = Object.getPrototypeOf(element);
  Object.getOwnPropertyDescriptor(prototype, 'value').set.call(element, ${JSON.stringify(String(value))});
  element.dispatchEvent(new Event(${JSON.stringify(tag === "select" ? "change" : "input")}, {bubbles: true}));
})()`);
const requests = () =>
  evaluate(`JSON.parse(sessionStorage.getItem('mining-requests'))`);
const mutations = async () => (await requests()).filter((row) => row.body);
const screen = (position) =>
  evaluate(`(() => {
    const {left, top, width, height} = document.querySelector('.viewport-scene canvas').getBoundingClientRect();
    const [x, y, z] = ${JSON.stringify(position)};
    const depth = Math.sqrt(7500) - (x + y + z) / Math.sqrt(3);
    const scale = height / (2 * Math.tan(75 * Math.PI / 360) * depth);
    return {x: left + width / 2 + (x-z) / Math.sqrt(2) * scale,
            y: top + height / 2 - (-x+2*y-z) / Math.sqrt(6) * scale};
  })()`);
const canvas = `document.querySelector('.viewport-scene canvas')`;
async function mode(value) {
  try {
    await wait(`document.querySelector('.viewport-scene')?.dataset.interactionMode === ${JSON.stringify(value)}`);
  } catch (cause) {
    throw new Error(`Could not enter ${value} mode`, { cause });
  }
}
const miningMode = `document.querySelector('[aria-label="Mining mode"]')`;
const elementMode = `document.querySelector('[aria-label="Mining element selection"]')`;
const selectedElementMode = `${elementMode}?.querySelector('[data-state="on"]')?.getAttribute('aria-label')`;
const explorerTree = `document.querySelector('#device-explorer [role="tree"]')`;
const jobRow = (id) => `${explorerTree}.querySelector('[data-mining-job-id="${id}"]')`;
const deviceRow = (id) => `${explorerTree}.querySelector('[data-device-id="${id}"]')`;
const railMining = btn("Mining", `document.querySelector('.device-selector-rail')`);
async function explorerRowPoint(row, inset = null) {
  await wait(row);
  await evaluate(`${row}.scrollIntoView({ block: 'nearest' })`);
  const hit = `(() => {
    const row = ${row};
    if (!row) return false;
    const { left, top, width, height } = row.getBoundingClientRect();
    const x = left + ${inset ?? "width / 2"};
    const y = top + height / 2;
    return row.contains(document.elementFromPoint(x, y)) && { x, y };
  })()`;
  return evaluate(`new Promise((resolve, reject) => {
    const deadline = performance.now() + 12000;
    function check() {
      const point = ${hit};
      if (point) return resolve(point);
      if (performance.now() > deadline) return reject(new Error("Explorer row is not visible"));
      requestAnimationFrame(check);
    }
    check();
  })`, true);
}
async function clickExplorerRow(row, modifiers = 0) {
  await wait(row);
  await evaluate(`${row}.dispatchEvent(new MouseEvent('click', {
    bubbles: true, cancelable: true,
    ctrlKey: ${Boolean(modifiers & 2)}, shiftKey: ${Boolean(modifiers & 8)}
  }))`);
}
const draftRow = (name) =>
  `[...${explorerTree}.querySelectorAll('[role="treeitem"][data-mining-draft-id]')].find(row => row.getAttribute('aria-label') === ${JSON.stringify(`${name}, mining draft`)})`;
const clickDraft = async (name) => {
  const row = draftRow(name);
  await wait(`${row} && ${row}.getAttribute('aria-disabled') !== 'true'`);
  await evaluate(`${row}.click()`);
};
const searchExplorer = async (value) => {
  const field = `document.querySelector('#device-explorer [aria-label="Search devices"]')`;
  await wait(field);
  await evaluate(`(() => {
    const input = ${field};
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(value)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
};
const selectElement = async (value) => {
  const label = value === "cube" ? "Cube Select" : "Face Select";
  await click(label);
  await wait(`${selectedElementMode} === ${JSON.stringify(label)}`);
};
const storedDrafts = `JSON.parse(localStorage.getItem('mining-drafts:' + JSON.stringify([location.origin, "1", "4", "minecraft:overworld"])))`;
const storedDraft = `(${storedDrafts}.drafts.find(draft => draft.id === ${storedDrafts}.rememberedId))`;
const menuItem = async (label) => {
  const item = `[...document.querySelectorAll('[role="menuitem"], [role="menuitemradio"]')].find(item => item.textContent.trim() === ${JSON.stringify(label)})`;
  await wait(item);
  await evaluate(`${item}.click()`);
};
async function key(key, code, modifiers = 0) {
  await send("Input.dispatchKeyEvent", { type: "keyDown", key, code, modifiers });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key, code, modifiers });
}
async function toggleMiningMode() {
  await wait(`${canvas}?.hasAttribute('data-mining-canvas')`);
  await evaluate(`${canvas}.focus()`);
  await key("Tab", "Tab");
}
async function movePointer(position) {
  const xy = await screen(position);
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", ...xy });
  return xy;
}
async function addBox(lower, size) {
  await click("New cube preview");
  for (const [axis, index] of [["X", 0], ["Y", 1], ["Z", 2]]) {
    await field(`Min ${axis}`, lower[index]);
    await field(`Size ${axis}`, size[index]);
  }
  await click("Add cube to draft");
}
async function brush(from, to = from, modifiers = 0) {
  const start = await screen(from);
  const end = await screen(to);
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", ...start });
  await send("Input.dispatchMouseEvent", {
    type: "mousePressed",
    ...start,
    button: "left",
    buttons: 1,
    clickCount: 1,
    modifiers,
  });
  await send("Input.dispatchMouseEvent", {
    type: "mouseMoved",
    ...start,
    button: "left",
    buttons: 1,
    modifiers,
  });
  await send("Input.dispatchMouseEvent", {
    type: "mouseMoved",
    ...end,
    button: "left",
    buttons: 1,
    modifiers,
  });
  await send("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    ...end,
    button: "left",
    clickCount: 1,
    modifiers,
  });
}
async function rightClickAt(xy) {
  await send("Input.dispatchMouseEvent", {
    type: "mousePressed", ...xy, button: "right", buttons: 2, clickCount: 1,
  });
  await send("Input.dispatchMouseEvent", {
    type: "mouseReleased", ...xy, button: "right", clickCount: 1,
  });
}
async function rightClick(position) {
  await rightClickAt(await movePointer(position));
}
const openDetails = (prefix) =>
  evaluate(`(() => {
  const summary = [...document.querySelectorAll('.selected-device-diagnostics summary')].find(row =>
    row.offsetHeight > 0 && row.textContent.trim().startsWith(${JSON.stringify(prefix)})
  );
  if (!summary.parentElement.open) summary.click();
})()`);
const allowAccess = `document.querySelector('.mining-access-opt-in input')`;
const toggleUnmapped = () =>
  evaluate(
    `[...document.querySelectorAll('.mining-draft label')].find(row => row.innerText.includes('Include unmapped blocks')).querySelector('input').click()`,
  );

try {
  await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", {
    width: 1500,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await send("Page.addScriptToEvaluateOnNewDocument", {
    source: `(${installFixture.toString()})()`,
  });
  await loadPage("Page.navigate", { url: web });
  await text("Boreal");
  await wait(`document.querySelector('.viewport-scene canvas')`);
  assert.equal(await evaluate(`!!${btn("Turtle details")}`), false);
  await mode("object");
  const chunkButtons = `document.querySelectorAll('.viewport-icon-menu-left button[aria-label="chunk select" i]')`;
  assert.equal(await evaluate(`${chunkButtons}.length`), 0);
  await clickExplorerRow(deviceRow(7));
  await toggleMiningMode();
  await mode("mining");
  await text("Select a mining area or press Shift+A to add one.");
  await key("A", "KeyA", 8);
  await wait(`document.querySelector('[aria-label="Viewport add menu"] [role="menuitem"]')?.textContent.trim() === 'Add Mining Job'`);
  await key("Escape", "Escape");
  await wait(`!document.querySelector('[aria-label="Viewport add menu"]')`);
  assert.equal(await evaluate(`!!${explorerTree}.querySelector('[data-mining-draft-id]')`), false);
  await toggleMiningMode();
  await mode("object");
  assert.equal(await evaluate(`${btn("Cursor")}.getAttribute('aria-pressed')`), "true");
  assert.equal(await evaluate(`!!${railMining}`), false);

  // Confirmed jobs appear in the regular tree with the pane closed.
  await evaluate(`sessionStorage.removeItem('mining-requests'); sessionStorage.setItem('mining-jobs', JSON.stringify(
    ['running', 'running', 'paused', 'completed'].map((status, index) => ({
      id: 201 + index, kind: index === 1 ? 'quarry' : 'mine', computer_id: 7,
      home: {x: 0, y: 63, z: 0}, status, reason: '', total: 5, mined: 0, skipped: 0,
    }))
  ))`);
  await loadPage("Page.reload");
  await wait(`${jobRow(202)} && ${deviceRow(9)}`);
  assert.equal(await evaluate(`!!${railMining}`), false);
  assert.equal((await requests()).some(({ route }) => route === "/mining/turtles"), false);
  assert.equal(await evaluate(`${jobRow(202)}.textContent.trim()`), "Quarry job #202");
  assert.equal(await evaluate(`${jobRow(202)}.id`), "mining-job:202");
  assert.equal(await evaluate(`${jobRow(202)}.closest('[role="tree"]') === ${deviceRow(9)}.closest('[role="tree"]')`), true);
  const jobEye = `${jobRow(202)}.querySelector('.device-visibility-toggle')`;
  await wait(`typeof window.finishJobRegion === 'function'`);
  assert.equal(await evaluate(`${jobEye}.getAttribute('aria-pressed')`), "true");
  await evaluate(`${jobEye}.focus()`);
  await wait(`document.activeElement === ${jobEye}`);
  for (const type of ["keyDown", "keyUp"])
    await send("Input.dispatchKeyEvent", { type, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
  await wait(`${jobEye}.getAttribute('aria-pressed') === 'false'`);
  await evaluate("window.finishJobRegion()");
  await evaluate(`${jobEye}.click()`);
  await wait(`${jobEye}.getAttribute('aria-pressed') === 'true'`);
  assert.notEqual(await evaluate(`${jobRow(202)}.getAttribute('aria-selected')`), "true");
  assert.equal((await requests()).filter(({ route }) => route === "/mining/jobs/202/region").length, 1);
  await evaluate(`${jobEye}.blur()`);
  await clickExplorerRow(deviceRow(9));
  await clickExplorerRow(jobRow(202), 8);
  await text("2 confirmed jobs selected");
  const emptyViewport = [20, 16, -20];
  // The Cursor rectangle clears devices when it contains no hits, but keeps mining rows selected.
  await brush(emptyViewport, [26, 16, -20]);
  await wait(`${deviceRow(9)}.getAttribute('aria-selected') === 'false'`);
  assert.equal(await evaluate(`${jobRow(202)}.getAttribute('aria-selected')`), "true");
  await clickExplorerRow(deviceRow(9), 2);
  await brush(emptyViewport, emptyViewport, 2);
  assert.equal(await evaluate(`${deviceRow(9)}.getAttribute('aria-selected')`), "true");
  assert.equal(await evaluate(`${jobRow(202)}.getAttribute('aria-selected')`), "true");
  await brush(emptyViewport);
  await wait(`!${explorerTree}.querySelector('[aria-selected="true"]')`);
  await wait(`!${btn("Turtle details")}`);
  await wait(`!${railMining}`);
  await clickExplorerRow(deviceRow(9));
  await clickExplorerRow(jobRow(202), 8);
  await text("2 confirmed jobs selected");
  const selectedJobs = () => evaluate(`[...${explorerTree}.querySelectorAll('[data-mining-job-id][aria-selected=true]')].map(row => Number(row.dataset.miningJobId))`);
  const bulk = `document.querySelector('[aria-label="Selected mining job actions"]')`;
  const bulkActions = () => evaluate(`[...${bulk}.querySelectorAll('button')].map(button => button.textContent.trim())`);
  assert.deepEqual(await selectedJobs(), [201, 202]);
  assert.deepEqual(await bulkActions(), ["Pause", "Cancel"]);
  assert.equal(await evaluate(`${deviceRow(9)}.getAttribute('aria-selected')`), "true");
  await clickExplorerRow(deviceRow(9), 2);
  await wait(`${deviceRow(9)}.getAttribute('aria-selected') === 'false'`);
  assert.equal(await evaluate(`!!${btn("Turtle details")}`), false);
  assert.equal(await evaluate(`!!${railMining}`), true);
  assert.deepEqual(await selectedJobs(), [201, 202]);
  await clickExplorerRow(deviceRow(9), 2);
  await wait(`${deviceRow(9)}.getAttribute('aria-selected') === 'true'`);
  assert.deepEqual(await evaluate(`[...${railMining}.parentElement.querySelectorAll('button')].map(button => button.getAttribute('aria-label'))`),
    ["Turtle details", "Turtle inventory", "Mining"]);
  await click("Turtle details");
  await text("Teleport to turtle");
  await click("Turtle inventory");
  await text("Inventory is empty.");
  await click("Mining");
  await clickExplorerRow(jobRow(203), 8);
  await text("3 confirmed jobs selected");
  assert.deepEqual(await bulkActions(), ["Cancel"]);
  await clickExplorerRow(jobRow(204), 8);
  await text("4 confirmed jobs selected");
  assert.deepEqual(await bulkActions(), []);
  await clickExplorerRow(jobRow(202), 8);
  await text("2 confirmed jobs selected");
  assert.deepEqual(await bulkActions(), ["Pause", "Cancel"]);
  assert.deepEqual(await mutations(), []);
  assert.equal((await requests()).some(({ route }) => route === "/mining/turtles"), false);
  await searchExplorer("Boreal");
  await wait(`!${railMining}`);
  await searchExplorer("");
  await wait(railMining);
  await evaluate(`${btn("Pause", bulk)}.click(); ${btn("Pause", bulk)}.click()`);
  await wait(`typeof window.finishBulkPause === 'function'`);
  assert.deepEqual((await mutations()).map(({ route }) => route), Array(2).fill("/mining/jobs/201/control"));
  assert.ok(await evaluate(`window.bulkPauseTimes[1] - window.bulkPauseTimes[0] >= 990`));
  await evaluate("window.finishBulkPause()");
  await text("Could not confirm pause for job #202: Fixture turtle busy");
  await wait(`document.querySelector('[aria-label="Mine job 201"]').textContent.includes("Paused")`);
  await wait(`document.querySelector('[aria-label="Quarry job 202"]').textContent.includes("Running")`);
  assert.deepEqual(await bulkActions(), ["Cancel"]);
  assert.deepEqual(await mutations(), [201, 201, 202].map((id) => ({
    route: `/mining/jobs/${id}/control`,
    query: { world_id: "4", dimension: "minecraft:overworld" },
    body: { action: "pause" }, csrf: "mining-smoke-session",
  })));
  await clickExplorerRow(deviceRow(9));
  await wait(`!${railMining}`);
  await click("Turtle details");
  await text("Teleport to turtle");
  await text("Could not confirm pause for job #202: Fixture turtle busy");
  await clickExplorerRow(jobRow(202), 8);
  await evaluate("window.limitBulkCancel = true");
  await click("Cancel", bulk);
  await text("Could not confirm cancel for job #201: Rate limit exceeded");
  await text("Did not send cancel for job #202");
  await evaluate("window.limitBulkCancel = false");
  await click("Cancel", bulk);
  await wait(`typeof window.finishBulkCancel === 'function'`);
  await evaluate("window.finishBulkCancel(); new Promise(resolve => setTimeout(resolve, 150))", true);
  await evaluate(`document.cookie = 'cc_csrf=replacement-session; path=/'`);
  await wait(`!document.querySelector('.mining-jobs').innerText.includes('Waiting for the server')`);
  assert.deepEqual((await mutations()).map(({ route }) => route), [
    "/mining/jobs/201/control", "/mining/jobs/201/control", "/mining/jobs/202/control",
    "/mining/jobs/201/control", "/mining/jobs/201/control",
  ]);
  await evaluate(`sessionStorage.removeItem('mining-jobs'); sessionStorage.removeItem('mining-requests')`);
  await loadPage("Page.reload");
  await text("Boreal");

  await click("Filter blocks");
  await text("minecraft:stone");
  await evaluate(
    `[...document.querySelectorAll('.block-type-filter li')].find(row => row.innerText.includes('minecraft:stone')).querySelector('input').click()`,
  );
  await wait(`${canvas}?.hasAttribute('data-mining-canvas')`);
  await evaluate(`${canvas}.focus()`);
  await key("A", "KeyA", 8);
  await wait(`document.querySelector('[role="menu"][aria-label="Viewport add menu"]')`);
  assert.deepEqual(
    await evaluate(`[...document.querySelectorAll('[aria-label="Viewport add menu"] [role="menuitem"]')].map(item => item.textContent.trim())`),
    ["Add Mining Job"],
  );
  await mode("object");
  await menuItem("Add Mining Job");
  await mode("mining");
  await text("Shapes (0)");
  assert.equal(await evaluate(`!!${railMining}`), false);
  const untouchedId = await evaluate(`${storedDraft}.id`);
  await click("Mine");
  assert.equal(await evaluate(`${storedDraft}.id`), untouchedId);
  assert.equal(await evaluate(`${btn("Mine")}.hasAttribute('aria-pressed')`), false);
  await wait(`document.querySelector('.viewport-mining-tools')?.offsetHeight > 0`);
  await click("Blocks");
  await click("Shape");
  await evaluate(`document.querySelector('.mining-draft input').focus()`);
  await key("Tab", "Tab");
  await mode("mining");
  await toggleMiningMode();
  await mode("object");
  assert.equal(await evaluate(`!!document.querySelector('.viewport-mining-tools')`), false);
  assert.equal(await evaluate(`${btn("Mine")}.hasAttribute('aria-pressed')`), false);
  await toggleMiningMode();
  await mode("mining");
  await click("New cube preview");
  assert.equal(await evaluate(`!!${draftRow("Mining job 1")}`), false);
  assert.equal(await evaluate(`!!${railMining}`), false);
  await field("Min X", -8);
  await field("Size Y", 2);
  await click("Copy viewport filter");
  await text("Selected types: minecraft:stone");
  await brush([29, 0.5, -18]);
  await text("Painted blocks (0)");
  await click("Add cube to draft");
  await wait(draftRow("Mining job 1"));
  await wait(railMining);
  assert.equal(await evaluate(`(() => {
    const draft = ${draftRow("Mining job 1")};
    const device = document.querySelector('#device-explorer [role="treeitem"][data-device-id]');
    return !!device && device.closest('[role="tree"]') === draft.closest('[role="tree"]') &&
      draft.id.startsWith('mining-draft:') && draft.getAttribute('aria-level') === '1' &&
      draft.getAttribute('aria-selected') === 'true';
  })()`), true);
  await searchExplorer("Mining job 1");
  await wait(`${draftRow("Mining job 1")} && !${explorerTree}.querySelector('[data-device-id]')`);
  await searchExplorer("");
  await wait(`${explorerTree}.querySelector('[data-device-id]')`);
  await click("Filter blocks");
  await click("Show all blocks");
  await click("Mining");
  await mode("mining");
  await click("Select shape 1");
  await click("Edit cube 1");
  await wait(`${draftRow("Mining job 1")}.getAttribute('aria-disabled') === 'true'`);
  await searchExplorer("Boreal");
  await wait(`!${railMining} && ${btn("Save cube changes")} && ${btn("Discard preview")}`);
  await clickExplorerRow(deviceRow(7));
  await mode("mining");
  assert.equal(await evaluate(`${deviceRow(7)}.getAttribute('aria-selected')`), "false");
  await text("Selected types: minecraft:stone");
  await click("Eyedropper");
  await brush([29, 0.5, -18]);
  await text("Selected types: minecraft:stone, minecraft:dirt");
  await text("Painted blocks (0)");
  await click("Save cube changes");
  await wait(`!${btn("Save cube changes")}`);
  await searchExplorer("");
  await wait(`${draftRow("Mining job 1")}.getAttribute('aria-disabled') === 'false'`);
  await text("(-8, 62, -1) through (-6, 63, 1)");
  const cutEdge = [-7, 0.5, 1.5];
  await movePointer(cutEdge);
  await key("R", "KeyR", 10);
  await text("1 X cut");
  const edge = await screen(cutEdge);
  await send("Input.dispatchMouseEvent", {
    type: "mouseWheel", ...edge, deltaY: -100, deltaX: 0,
  });
  await text("2 X cuts");
  assert.equal(await evaluate(`!!${btn("Review Mine job")}`), false);
  await brush(cutEdge);
  await text("Shapes (1)");
  await wait(`${storedDraft}.shapes[0].geometry.faces?.length === 14`);
  await key("z", "KeyZ", 2);
  await wait(`${storedDraft}.shapes[0].geometry.kind === 'box'`);
  await key("Z", "KeyZ", 10);
  await wait(`${storedDraft}.shapes[0].geometry.faces?.length === 14`);
  await key("z", "KeyZ", 2);
  await wait(`${storedDraft}.shapes[0].geometry.kind === 'box'`);
  await movePointer([-7, 0.5, 0]);
  await wait(`${canvas}.hasAttribute('data-mining-face-hover')`);
  await brush([-7, 0.5, 0]);
  await text("Face selected · E to extrude · G to move");
  await key("g", "KeyG");
  await key("y", "KeyY");
  await movePointer([-7, 2.5, 0]);
  await text("Grid move: 0, 2, 0");
  await rightClick([-7, 0.5, 0]);
  await wait(`!${canvas}.hasAttribute('data-mining-gesture')`);
  assert.equal(await evaluate(`${storedDraft}.shapes[0].geometry.kind`), "box");
  await brush([-7, 0.5, 0]);
  await text("Face selected · E to extrude · G to move");
  await key("g", "KeyG");
  await key("y", "KeyY");
  await movePointer([-7, 2.5, 0]);
  await text("Grid move: 0, 2, 0");
  await brush([-7, 2.5, 0]);
  await wait(`${storedDraft}.shapes[0].geometry.faces?.length === 6`);
  await key("z", "KeyZ", 2);
  await wait(`${storedDraft}.shapes[0].geometry.kind === 'box'`);
  await brush([-7, 0.5, 0]);
  await text("Face selected · E to extrude · G to move");
  await key("e", "KeyE");
  await wait(`${canvas}.getAttribute('data-mining-gesture') === 'extrude'`);
  assert.equal(await evaluate(`${canvas}.hasAttribute('data-mining-face-hover')`), false);
  await key("y", "KeyY");
  await movePointer([-7, 2.5, 0]);
  await text("Grid move: 0, 2, 0");
  assert.equal(await evaluate(`!!${btn("Review Mine job")}`), false);
  await brush([-7, 2.5, 0]);
  await text("Custom shape 1");
  await click("New cube preview");
  await field("Min X", 20);
  await click("Add cube to draft");
  await text("Shapes (2)");
  await click("Edit cube 2");
  await field("Min Z", -2);
  await click("Save cube changes");
  await text("(20, 62, -2) through (22, 64, 0)");
  await click("Add cube");
  await text("Shapes (3)");
  await selectElement("cube");
  await brush([-7, 2.5, 0]);
  await wait(`${btn("Select shape 1")}.getAttribute("aria-pressed") === "true"`);
  const beforeCubeTransform = await evaluate(`${storedDraft}.shapes[0].geometry`);
  await key("g", "KeyG");
  await wait(`${canvas}.getAttribute('data-mining-gesture') === 'move-shape'`);
  await key("x", "KeyX");
  await movePointer([-3, 2.5, 0]);
  const gridMove = `document.querySelector('.viewport-mining-status')?.textContent.match(/Grid move: ([1-9][0-9]*), 0, 0 · Click to apply/)`;
  await wait(gridMove);
  const movedX = Number(await evaluate(`${gridMove}[1]`));
  assert.deepEqual(await evaluate(`${storedDraft}.shapes[0].geometry`), beforeCubeTransform);
  await brush([-3, 2.5, 0]);
  await wait(`${storedDraft}.shapes[0].geometry.vertices[0].x === ${beforeCubeTransform.vertices[0].x + movedX}`);
  assert.deepEqual(
    await evaluate(`${storedDraft}.shapes[0].geometry.vertices`),
    beforeCubeTransform.vertices.map(vertex => ({ ...vertex, x: vertex.x + movedX })),
  );
  await key("z", "KeyZ", 2);
  await wait(`${storedDraft}.shapes[0].geometry.vertices[0].x === ${beforeCubeTransform.vertices[0].x}`);

  await brush([-7, 2.5, 0]);
  const startScale = await screen([-7, 2.5, 0]);
  const coordinateBounds = axis => {
    const values = beforeCubeTransform.vertices.map(vertex => vertex[axis]);
    return [Math.min(...values), Math.max(...values)];
  };
  const midpoint = axis => coordinateBounds(axis).reduce((a, b) => (a + b) / 2) - 0.5;
  const pivot = await screen([midpoint("x"), midpoint("y") - 63, midpoint("z")]);
  const dx = startScale.x - pivot.x;
  const dy = startScale.y - pivot.y;
  const radius = Math.hypot(dx, dy);
  const endScale = { x: startScale.x + dx * 22 / radius, y: startScale.y + dy * 22 / radius };
  await key("s", "KeyS");
  await wait(`${canvas}.getAttribute('data-mining-gesture') === 'scale-shape'`);
  await key("x", "KeyX");
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", ...endScale });
  await text("on X · Click to apply");
  assert.deepEqual(await evaluate(`${storedDraft}.shapes[0].geometry`), beforeCubeTransform);
  await send("Input.dispatchMouseEvent", { type: "mousePressed", ...endScale, button: "left", buttons: 1, clickCount: 1 });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", ...endScale, button: "left", clickCount: 1 });
  await wait(`Math.min(...${storedDraft}.shapes[0].geometry.vertices.map(vertex => vertex.x)) < ${coordinateBounds("x")[0]}`);
  const afterScale = await evaluate(`${storedDraft}.shapes[0].geometry`);
  assert.deepEqual(
    afterScale.vertices.map(({ y, z }) => ({ y, z })),
    beforeCubeTransform.vertices.map(({ y, z }) => ({ y, z })),
  );
  await key("z", "KeyZ", 2);
  await wait(`Math.min(...${storedDraft}.shapes[0].geometry.vertices.map(vertex => vertex.x)) === ${coordinateBounds("x")[0]}`);
  assert.deepEqual(await evaluate(`${storedDraft}.shapes[0].geometry`), beforeCubeTransform);

  await brush([0, 1.5, 0]);
  await wait(`${btn("Select shape 3")}.getAttribute("aria-pressed") === "true"`);
  await rightClick([0, 1.5, 0]);
  await menuItem("Remove Cube");
  await text("Shapes (2)");
  await key("z", "KeyZ", 2);
  await text("Shapes (3)");
  await key("Z", "KeyZ", 10);
  await text("Shapes (2)");
  await click("Paint blocks");
  await brush([18, 0.5, -18], [29, 0.5, -18]);
  await text("Painted blocks (2)");
  await click("Keep blocks");
  await brush([18, 0.5, -18]);
  await text("Kept blocks (1)");
  await click("Paint blocks");
  await text("Kept blocks (1)");
  await click("Keep blocks");
  await brush([18, 0.5, -18]);
  await text("Kept blocks (0)");
  await brush([18, 0.5, -18]);
  await text("Kept blocks (1)");
  await evaluate(
    `[...document.querySelectorAll('.mining-draft label')].find(row => row.innerText.includes('Include unmapped blocks')).querySelector('input').click()`,
  );
  await field("Named turtle", 8, "select");
  await text("Controller update required");
  await field("Named turtle", 7, "select");
  await click("Review Mine job");
  await text("Boreal (#7) · Test world · minecraft:overworld");
  await text("Avoid concurrent world edits in the work area.");
  assert.equal((await mutations()).length, 0);
  await click("Confirm and start");
  await text("Job #101 was saved, but starting it was not confirmed");
  assert.equal(
    await evaluate(
      `!!document.querySelector('[aria-label="Review Mine job"]')`,
    ),
    true,
  );
  await wait(jobRow(101));
  const [create, resume] = await mutations();
  assert.deepEqual(create.body, {
    computer_id: 7,
    expected_home: { x: 0, y: 63, z: 0 },
    selection: {
      cuboids: [
        {
          lower: { x: 20, y: 62, z: -2 },
          upper: { x: 22, y: 64, z: 0 },
          block_types: null,
        },
      ],
      run_shapes: [{
        runs: [62, 63, 64, 65].flatMap((y) => [-1, 0, 1].map((z) => ({ y, z, min_x: -8, max_x: -6 }))),
        block_types: ["minecraft:stone", "minecraft:dirt"],
      }],
      painted: [
        { x: 18, y: 63, z: -18, block_type: "minecraft:stone" },
        { x: 29, y: 63, z: -18, block_type: "minecraft:dirt" },
      ],
      keep: [{ x: 18, y: 63, z: -18 }],
      include_unmapped: false,
    },
  });
  assert.deepEqual(resume.body, { action: "resume" });
  assert.equal(create.csrf, "mining-smoke-session");
  assert.equal(resume.csrf, create.csrf);
  await loadPage("Page.reload");
  await text("Boreal");
  await wait(`${draftRow("Mining job 1")}?.getAttribute('aria-selected') === 'true'`);
  await click("Mining");
  await mode("object");
  assert.equal(
    await evaluate(`document.querySelector('.mining-draft input').value`),
    "Mining job 1",
    "Restored the original editable draft after a failed Resume",
  );
  await clickExplorerRow(jobRow(101));
  await text("Paused · Not started");
  await click("Resume");
  await text("Running");
  assert.equal(
    (await mutations()).filter((row) => row.route === "/mining/jobs").length,
    1,
  );
  await click("Pause");
  await text("Paused");
  await click("Check recovery");
  await text("No uncertain action to resolve for this job.");
  assert.equal(await evaluate(`!!${btn("Abandon uncertain action")}`), false);
  await evaluate(`(() => {
    const jobs = JSON.parse(sessionStorage.getItem('mining-jobs'));
    jobs[0].status = 'servicing';
    jobs[0].reason = 'At home: unload and refuel';
    sessionStorage.setItem('mining-jobs', JSON.stringify(jobs));
  })()`);
  await click("Refresh mining data");
  await text("Servicing · At home: unload and refuel");
  const servicingJob = `document.querySelector('[aria-label="Mine job 101"]')`;
  assert.deepEqual(
    await evaluate(
      `[...${servicingJob}.querySelectorAll('.mining-actions button')].map(item => item.textContent.trim())`,
    ),
    ["Resume", "Cancel"],
  );
  await click("Resume", servicingJob);
  await wait(`${servicingJob}.textContent.includes('Running')`);
  assert.deepEqual((await mutations()).at(-1).body, { action: "resume" });
  assert.equal(
    await evaluate(`!!${btn("Check recovery", servicingJob)}`),
    false,
  );
  await click("Pause", servicingJob);
  await wait(`${servicingJob}.textContent.includes('Paused')`);
  await evaluate(`sessionStorage.setItem('uncertain-mining-action', 'true')`);
  await click("Check recovery", servicingJob);
  await wait(`typeof window.finishPausedRecovery === 'function'`);
  await click("Cancel");
  await text("Cancelling · Waiting for the uncertain action to be resolved");
  await evaluate(
    "new Promise(resolve => { window.finishPausedRecovery(); requestAnimationFrame(() => requestAnimationFrame(resolve)); })",
    true,
  );
  assert.equal(await evaluate(`!!${btn("Abandon uncertain action")}`), false);
  await click("Check recovery", servicingJob);
  await text("Uncertain action: dig at (-5, 63, 2).");
  await text("No reinspection observation is available.");
  assert.equal(
    await evaluate(`document.body.innerText.includes('minecraft:gold_ore')`),
    false,
  );
  await text(
    "The outcome is unknown. Abandoning this action means it will not be retried.",
  );
  assert.equal(
    await evaluate(
      `document.body.innerText.includes("do not render raw recovery evidence")`,
    ),
    false,
  );
  assert.equal(
    await evaluate(`document.body.innerText.includes("a".repeat(32))`),
    false,
  );
  const recoveryPosts = async () =>
    (await mutations()).filter(
      (row) => row.route === "/mining/jobs/101/reconcile",
    );
  assert.equal((await recoveryPosts()).length, 0);
  await click("Abandon uncertain action", servicingJob);
  await text("The updated controller must be quiescent to resolve an action");
  assert.equal(await evaluate(`!!${btn("Abandon uncertain action")}`), false);
  await evaluate(
    `sessionStorage.setItem('recovery-observation', JSON.stringify({ rechecked: true, observed: 'invalid block ID' }))`,
  );
  await click("Check recovery", servicingJob);
  await text("No reinspection observation is available.");
  await evaluate(
    `sessionStorage.setItem('recovery-observation', JSON.stringify({ rechecked: true, observed: 'minecraft:air' }))`,
  );
  await click("Check recovery", servicingJob);
  await text(
    "Latest reinspection: minecraft:air. This does not prove the dig ran.",
  );
  await click("Abandon uncertain action", servicingJob);
  await text("Cancelled after operator resolved the outstanding action");
  assert.equal(
    await evaluate(`!!${btn("Check recovery", servicingJob)}`),
    false,
  );
  const posts = await recoveryPosts();
  assert.equal(posts.length, 2);
  for (const post of posts)
    assert.deepEqual(post.body, {
      job_token: "a".repeat(32),
      action_token: null,
      sequence: 23,
      abandon: true,
    });

  // Search the selected named draft, including disconnected shapes and a Keep exclusion.
  await click("New mining job");
  await mode("mining");
  assert.equal(await evaluate(`!!${draftRow("Mining job 2")}`), false);
  const searchDraft = await evaluate(`${storedDraft}.id`);
  const earlierDraft = await evaluate(`${storedDrafts}.drafts.find(job => job.name === "Mining job 1").id`);
  await toggleMiningMode();
  await mode("object");
  await toggleMiningMode();
  await mode("mining");
  assert.equal(await evaluate(`document.querySelector('.mining-draft input').value`), "Mining job 2");
  await clickDraft("Mining job 1");
  await wait(`${storedDraft}.id === ${JSON.stringify(earlierDraft)}`);
  await click("Mine");
  await wait(`${storedDraft}.id === ${JSON.stringify(searchDraft)}`);
  assert.equal(await evaluate(`!!${draftRow("Mining job 2")}`), false);
  await addBox([-4, -5, -3], [4, 1, 1]);
  await addBox([0, -5, 1], [3, 1, 1]);
  await addBox([18, 63, -18], [3, 1, 1]);
  await click("Keep blocks");
  await brush([18, 0.5, -18]);
  await text("Kept blocks (1)");
  const chooseSearchOre = async () => {
    await openDetails("Ore types");
    await field("Block ID", "minecraft:iron_ore");
    await click("Add block type");
  };
  await click("Search");
  await text("Exact region · 9 selected cells");
  await chooseSearchOre();
  await click("Search map");
  await wait("typeof window.finishStaleSearch === 'function'");
  await click("Back to Mine");
  await clickDraft("Mining job 1");
  await text("Custom shape 1");
  await clickDraft("Mining job 2");
  await text("Shapes (3)");
  await evaluate(`${draftRow("Mining job 1")}.dispatchEvent(new MouseEvent('click', {bubbles: true, shiftKey: true}))`);
  await text("Assign turtles to mining areas");
  await mode("mining");
  assert.equal(await evaluate(`!!${btn("Review Mine job")}`), false);
  await clickDraft("Mining job 2");
  await mode("mining");
  await click("Search");
  await chooseSearchOre();
  await click("Search map");
  await text("Not surveyed");
  await evaluate(
    "new Promise(resolve => { window.finishStaleSearch(); requestAnimationFrame(() => requestAnimationFrame(resolve)); })",
    true,
  );
  assert.equal(
    await evaluate(`document.body.innerText.includes('Stale Search source')`),
    false,
  );
  await click("Search map");
  await text("No ore observed");
  await openDetails("Optional stationary Geo Scanner");
  await field("Scout turtle", 9, "select");
  await click("Scan current position");
  await text("Scanner cooling down");
  await click("Scan current position");
  await text("Geo Scanner at (3, 63, 0)");
  await text("Source: Map observations. 5 observed · 4 not surveyed");
  await openDetails("minecraft:iron_ore vein");
  await text("Fragment 1 of 2 · 2 blocks in this fragment");
  await click("Select fragment");
  await text("Selected exact targets (2 of 256)");
  assert.equal(await evaluate(`!!${btn("Select entire vein")}`), false);
  await click("Load more results");
  await text("Map observations changed. Reload Search results");
  assert.equal(
    await evaluate(`!!document.querySelector('.mining-search-results')`),
    false,
  );
  await click("Reload Search results");
  await text("Selected exact targets (0 of 256)");
  await openDetails("minecraft:iron_ore vein");
  await click("Select fragment");
  await click("Load more results");
  await text("Page 2");
  await text("Fragment 2 of 2 · 1 block in this fragment");
  await openDetails("minecraft:iron_ore vein");
  await evaluate(
    `document.querySelector('.mining-search-results input[type="checkbox"]').click()`,
  );
  await text("Selected exact targets (3 of 256)");
  await click("Previous page");
  await text("Page 1");

  const scout = (await mutations()).find(
    (row) => row.route === "/mining/search/scan",
  );
  assert.deepEqual(scout.body, {
    computer_id: 9,
    selection: {
      runs: [
        { y: -5, z: -3, min_x: -4, max_x: -1 },
        { y: -5, z: 1, min_x: 0, max_x: 2 },
        { y: 63, z: -18, min_x: 19, max_x: 20 },
      ],
      ore_types: ["minecraft:iron_ore"],
    },
  });
  assert.deepEqual(
    (await mutations())
      .filter((row) => row.route === "/mining/search")
      .map(({ query }) => [query.page, query.revision]),
    [
      ["0", undefined],
      ["0", undefined],
      ["0", undefined],
      ["0", undefined],
      ["1", "map revision/1"],
      ["0", undefined],
      ["1", "map revision/2"],
    ],
  );
  assert.ok((await mutations()).filter((row) => row.route === "/mining/search").every(
    (row) => JSON.stringify(row.body.runs) === JSON.stringify(scout.body.selection.runs)
  ));
  await click("Add selected targets to Mine draft");
  await text("Painted blocks (3)");
  await text("Kept blocks (1)");
  await field("Named turtle", 7, "select");
  await click("Review Mine job");
  await text("Avoid concurrent world edits in the work area.");
  await openDetails("Painted coordinates");
  await text("(-3, -5, -3) · minecraft:iron_ore");
  await text("(-2, -5, -3) · minecraft:iron_ore");
  await text("(1, -5, 1) · minecraft:iron_ore");
  assert.equal(
    (await mutations()).filter((row) => row.route === "/mining/jobs").length,
    1,
  );
  assert.equal(await evaluate(`${allowAccess}.checked`), false);
  await evaluate(`${allowAccess}.click()`);
  assert.ok(
    !(await mutations()).some((row) => row.route === "/mining/access-preview"),
  );
  await click("Preview access routes");
  await wait("typeof window.finishStaleAccess === 'function'");
  await toggleUnmapped();
  await text("The draft or assignment changed. Review it again.");
  await click("Review current draft again");
  assert.equal(await evaluate(`${allowAccess}.checked`), false);
  await evaluate(`${allowAccess}.click()`);
  await click("Preview access routes");
  await text("2 targets · 15 moves · host-rock digs: 0");
  await text("3 targets · 8 moves · host-rock digs: 1");
  await evaluate(
    "new Promise(resolve => { window.finishStaleAccess(); requestAnimationFrame(() => requestAnimationFrame(resolve)); })",
    true,
  );
  await text("(2, 63, 0) · minecraft:stone");
  assert.equal(
    await evaluate(`document.body.innerText.includes("minecraft:deepslate")`),
    false,
  );
  await click("Approve corridor");
  await text("This exact corridor is approved");
  await evaluate("window.moveMiningTurtle(1)");
  await text("The turtle moved or its pose is missing.");
  await evaluate("window.moveMiningTurtle(0)");
  await wait(`${allowAccess} && !${allowAccess}.checked`);
  assert.equal(
    await evaluate(`!!${btn("Confirm and start with approved corridor")}`),
    false,
  );
  await evaluate(`${allowAccess}.click()`);
  await click("Preview access routes");
  await text("Exact corridor: 2 cells · access dig budget: 1");
  await click("Approve corridor");
  assert.equal(
    (await mutations()).filter((row) => row.route === "/mining/jobs").length,
    1,
  );
  await click("Confirm and start with approved corridor");
  const searchedMine = (await mutations())
    .filter((row) => row.route === "/mining/jobs")
    .at(-1);
  assert.deepEqual(searchedMine.body, {
    computer_id: 7,
    expected_home: { x: 0, y: 63, z: 0 },
    selection: {
      cuboids: [
        { lower: { x: -4, y: -5, z: -3 }, upper: { x: -1, y: -5, z: -3 }, block_types: null },
        { lower: { x: 0, y: -5, z: 1 }, upper: { x: 2, y: -5, z: 1 }, block_types: null },
        { lower: { x: 18, y: 63, z: -18 }, upper: { x: 20, y: 63, z: -18 }, block_types: null },
      ],
      painted: [
        { x: -3, y: -5, z: -3, block_type: "minecraft:iron_ore" },
        { x: -2, y: -5, z: -3, block_type: "minecraft:iron_ore" },
        { x: 1, y: -5, z: 1, block_type: "minecraft:iron_ore" },
      ],
      keep: [{ x: 18, y: 63, z: -18 }],
      include_unmapped: false,
    },
    confirmed_access: {
      cells: [
        { x: 1, y: 63, z: 0, block_type: "minecraft:air" },
        { x: 2, y: 63, z: 0, block_type: "minecraft:stone" },
      ],
      dig_budget: 1,
    },
  });
  const { confirmed_access: approved, ...reviewRequest } = searchedMine.body;
  assert.equal(approved.dig_budget, 1);
  assert.deepEqual(
    (await mutations())
      .filter((row) => row.route === "/mining/access-preview")
      .at(-1).body,
    reviewRequest,
  );
  await wait(
    `document.querySelector('[aria-label="Mine job 102"]')?.textContent.includes("Running")`,
  );
  await click(
    "Cancel",
    `document.querySelector('[aria-label="Mine job 102"]')`,
  );
  await wait(
    `document.querySelector('[aria-label="Mine job 102"]')?.textContent.includes("Cancelled")`,
  );

  // Quarry uses the same shaped draft region in its preview and confirmation.
  await toggleMiningMode();
  await mode("object");
  await click("New mining job");
  await mode("mining");
  const quarryDraft = await evaluate(`${storedDraft}.id`);
  assert.notEqual(quarryDraft, searchDraft);
  await addBox([-15, -6, -12], [3, 3, 1]);
  await addBox([-13, -6, -11], [3, 3, 1]);
  await click("Quarry");
  await text("Exact region · 18 selected cells");
  await openDetails("Additional allowed types");
  const additions = `document.querySelector('fieldset[aria-label="Additional allowed types"]')`;
  await field("Block ID", "minecraft:stone", "input", additions);
  await click("Add block type", additions);
  await field("Named turtle", 7, "select");
  await click("Review Quarry job");
  await text("Avoid concurrent world edits in the work area.");
  await text(
    "Natural and player-placed blocks of the same type are indistinguishable.",
  );
  assert.equal(
    (await mutations()).filter((row) => row.route === "/mining/quarry/jobs")
      .length,
    0,
  );
  await text(
    "Could not preview Quarry entry: Map preview temporarily unavailable",
  );
  assert.equal(await evaluate(`${btn("Confirm and start")}.disabled`), false);
  await click("Refresh mapped approach");
  await text("No known mapped Quarry approach.");
  await text("No mapped air approach to this layer");
  assert.equal(await evaluate(`${btn("Confirm and start")}.disabled`), false);
  await click("Refresh mapped approach");
  await wait("typeof window.finishStaleQuarryEntry === 'function'");
  await openDetails("Excluded types");
  const exclusions = `document.querySelector('fieldset[aria-label="Excluded types"]')`;
  await field("Block ID", "minecraft:dirt", "input", exclusions);
  await click("Add block type", exclusions);
  await text("Excluded types (1)");
  await text("The draft or assignment changed. Review it again.");
  assert.equal(
    await evaluate(
      `!!document.querySelector('[aria-label="Quarry entry preview"]')`,
    ),
    false,
  );
  await evaluate("window.moveMiningTurtle(1)");
  await text("The turtle moved or its pose is missing.");
  await click("Review current draft again");
  await text("Checking for a mapped Quarry approach…");
  const createQuarry = async () =>
    (await mutations()).filter((row) => row.route === "/mining/quarry/jobs");
  const quarryPreviews = async () =>
    (await mutations()).filter((row) => row.route === "/mining/quarry/entry");
  assert.equal(
    (await quarryPreviews()).length,
    3,
    "Wait for the old probe before starting a new one",
  );
  assert.equal(await evaluate(`${btn("Confirm and start")}.disabled`), true);
  await evaluate(
    "new Promise(resolve => { window.finishStaleQuarryEntry(); requestAnimationFrame(() => requestAnimationFrame(resolve)); })",
    true,
  );
  await wait("typeof window.finishCurrentQuarryEntry === 'function'");
  assert.equal(await evaluate(`${btn("Confirm and start")}.disabled`), true);
  assert.equal(
    await evaluate(`document.body.innerText.includes('(-10, -5, -12)')`),
    false,
  );
  await evaluate(`${btn("Confirm and start")}.click()`);
  assert.equal((await createQuarry()).length, 0);
  await evaluate("window.finishCurrentQuarryEntry()");
  await text("Mapped Quarry entry: (-15, -4, -12).");
  await text("This is a bounded map preview, not a live verification.");
  await click("Confirm and start");
  await text(
    "Job creation was not confirmed: A Mine readiness check is already pending",
  );
  const quarryReview = `document.querySelector('[aria-label="Review Quarry job"]')`;
  assert.equal(
    await evaluate(
      `${quarryReview}.textContent.includes('Mapped Quarry entry: (-15, -4, -12).')`,
    ),
    true,
  );
  await click("Confirm and start");
  await wait(
    `document.querySelector('[aria-label="Quarry job 103"]')?.textContent.includes("Running")`,
  );
  assert.deepEqual(
    await evaluate(`${storedDrafts}.drafts.map(job => job.id)`),
    [earlierDraft],
    "Only the exact submitted Quarry draft is retired",
  );
  await wait(draftRow("Mining job 1"));
  assert.equal(await evaluate(`!!${draftRow("Mining job 2")}`), false);
  const [refused, quarry] = await createQuarry();
  assert.equal((await createQuarry()).length, 2);
  assert.deepEqual(refused.body, quarry.body);
  assert.deepEqual(quarry.body, {
    computer_id: 7,
    expected_home: { x: 1, y: 63, z: 0 },
    plan: {
      runs: [-6, -5, -4].flatMap((y) => [
        { y, z: -12, min_x: -15, max_x: -13 },
        { y, z: -11, min_x: -13, max_x: -11 },
      ]),
      block_policy: {
        include: ["minecraft:stone"],
        exclude: ["minecraft:dirt"],
      },
    },
  });
  assert.deepEqual(
    (await mutations())
      .filter((row) => row.route === "/mining/quarry/entry")
      .at(-1).body,
    quarry.body,
  );
  assert.deepEqual(
    (await mutations()).find((row) => row.route === "/mining/jobs/103/control")
      .body,
    { action: "resume" },
  );
  assert.ok(
    (await requests()).every(
      (row) =>
        row.query.world_id === "4" &&
        row.query.dimension === "minecraft:overworld",
    ),
  );
  const mutationCount = (await mutations()).length;
  await click("Mine");
  await mode("mining");
  await text("Shapes (0)");
  assert.equal(await evaluate(`!!${draftRow("Mining job 2")}`), false);
  await click("New cube preview");
  await click("Discard preview");
  assert.equal(await evaluate(`!!${draftRow("Mining job 2")}`), false);
  assert.equal(await evaluate(`${btn("Undo last geometry edit")}.disabled`), true);
  await evaluate(`${canvas}.focus()`);
  await key("A", "KeyA", 8);
  const editAddMenuItems = `[...document.querySelectorAll('[aria-label="Viewport add menu"] [role="menuitem"]')].map(item => item.textContent.trim())`;
  await wait(`${editAddMenuItems}.length > 0`);
  assert.deepEqual(await evaluate(editAddMenuItems), ["Add Cube"]);
  await menuItem("Add Cube");
  await text("Shapes (1)");
  await text("(-1, 62, -1) through (1, 64, 1)");
  assert.equal(await evaluate(`!!${btn("Add cube to draft")}`), false);
  await wait(`document.querySelector('[aria-label="Select shape 1"]')?.getAttribute('aria-pressed') === 'true'`);
  // Even at the same camera target, a second quick cube can be edited immediately.
  await click("Add cube");
  await text("Shapes (2)");
  await brush([0, 1.5, 0]);
  await text("Face selected · E to extrude · G to move");
  await wait(`${btn("Select shape 2")}.getAttribute('aria-pressed') === 'true'`);
  await key("g", "KeyG");
  await wait(`${canvas}.getAttribute('data-mining-gesture') === 'move'`);
  await key("Escape", "Escape");
  await wait(`!${canvas}.hasAttribute('data-mining-gesture')`);
  await wait(`${btn("Scale")}.disabled && ${btn("Move")}.disabled === false`);
  await key("s", "KeyS");
  assert.equal(await evaluate(`${canvas}.hasAttribute('data-mining-gesture')`), false);
  assert.equal(await evaluate(`${storedDraft}.shapes[1].geometry.kind`), "box");
  await key("1", "Digit1");
  await wait(`${selectedElementMode} === 'Cube Select' && !${btn("Scale")}.disabled`);
  await key("2", "Digit2");
  await wait(`${selectedElementMode} === 'Face Select'`);
  await key("z", "KeyZ", 2);
  await text("Shapes (1)");
  const quickShape = `${storedDraft}.shapes[0].geometry`;
  const quickWidth = `${quickShape}.upper.x - ${quickShape}.lower.x + 1`;
  const originalWidth = await evaluate(quickWidth);
  await click("Edit cube 1");
  await field("Size X", 70000);
  await click("Save cube changes");
  await wait(`${quickWidth} === 70000`);
  await text("This box is too large to review");
  await click("Undo last geometry edit");
  await wait(`${quickWidth} === ${originalWidth}`);
  await click("Redo last geometry edit");
  await wait(`${quickWidth} === 70000`);
  await click("Undo last geometry edit");
  await wait(`${quickWidth} === ${originalWidth}`);
  const firstQuickId = await evaluate(`${storedDraft}.id`);
  assert.equal(await evaluate(`${miningMode}.nextElementSibling === ${elementMode}`), true);
  assert.equal(await evaluate(selectedElementMode), "Face Select");
  assert.equal(
    await evaluate(`${miningMode}.offsetHeight === document.querySelector('.viewport-clock').offsetHeight`),
    true,
  );
  const eyeForCurrentDraft = `${draftRow("Mining job 2")}.querySelector('.device-visibility-toggle')`;
  await evaluate(`${canvas}.focus()`);
  await key("h", "KeyH");
  await wait(`${eyeForCurrentDraft}.getAttribute('aria-pressed') === 'false'`);
  await mode("mining");
  await evaluate(`${eyeForCurrentDraft}.click()`);
  await wait(`${eyeForCurrentDraft}.getAttribute('aria-pressed') === 'true'`);

  // Cube Select hides only the picked shape; the Explorer eye restores hidden shapes.
  await addBox([8, 62, -6], [3, 3, 3]);
  await text("Shapes (2)");
  await selectElement("cube");
  await brush([9, 1.5, -5]);
  await wait(`${btn("Select shape 2")}.getAttribute('aria-pressed') === 'true'`);
  const shapesBeforeHide = await evaluate(`${storedDraft}.shapes`);
  await key("h", "KeyH");
  await wait(`${eyeForCurrentDraft}.getAttribute('aria-pressed') === 'mixed'`);
  await wait(`${btn("Select shape 2")}.getAttribute('aria-pressed') === 'false'`);
  await mode("mining");
  await key("h", "KeyH");
  assert.equal(await evaluate(`${eyeForCurrentDraft}.getAttribute('aria-pressed')`), "mixed");
  const cubeHover = `${canvas}.hasAttribute('data-mining-face-hover')`;
  await movePointer([0, 1.5, 0]);
  await wait(cubeHover);
  await movePointer([9, 1.5, -5]);
  await wait(`!${cubeHover}`);
  await brush([0, 1.5, 0]);
  await wait(`${btn("Select shape 1")}.getAttribute('aria-pressed') === 'true'`);
  await key("h", "KeyH");
  await wait(`${eyeForCurrentDraft}.getAttribute('aria-pressed') === 'false'`);
  assert.deepEqual(await evaluate(`${storedDraft}.shapes`), shapesBeforeHide);
  await evaluate(`${eyeForCurrentDraft}.click()`);
  await wait(`${eyeForCurrentDraft}.getAttribute('aria-pressed') === 'true'`);
  await movePointer([9, 1.5, -5]);
  await wait(cubeHover);
  await evaluate(`${canvas}.focus()`);
  await key("z", "KeyZ", 2);
  await text("Shapes (1)");

  await click("Animate mining hatches");
  await wait(`${btn("Animate mining hatches")}.getAttribute('aria-pressed') === 'false'`);
  await click("Animate mining hatches");
  // Toggle once per visited chunk and add an inclusive rectangle from the last anchor.
  const chunkActions = `document.querySelector('[role="group"][aria-label="Chunk preview actions"]')`;
  await click("Chunk Select");
  await text("Drag to toggle");
  assert.equal(await evaluate(`${btn("Chunk Select")}.getAttribute('aria-pressed')`), "true");
  assert.equal(await evaluate(`document.querySelector('[aria-label="Chunk selection actions"]') === null`), true);
  assert.ok(await evaluate(`(() => {
    const group = ${chunkActions};
    return group.parentElement.lastElementChild === group &&
      group.getBoundingClientRect().top > group.previousElementSibling.getBoundingClientRect().bottom &&
      [...group.querySelectorAll('button')].every(button => button.disabled);
  })()`));
  await brush([-20, 0, -18]);
  await text("1 chunk · Preview");
  await brush([-20, 0, -18]);
  await text("0 chunks · Preview");
  await brush([5, 0, -18], [5, 0, -18], 8);
  await text("3 chunks · Preview");
  await click("Clear chunk preview", chunkActions);
  await text("0 chunks · Preview");
  await brush([5, 0, -18], [5, 0, -18], 8);
  await text("1 chunk · Preview");
  await click("Clear chunk preview", chunkActions);
  await text("0 chunks · Preview");
  await brush([-20, 0, -18], [5, 0, -18]);
  await text("3 chunks · Preview");
  await brush([21, 0, 5], [21, 0, 5], 8);
  await text("8 chunks · Preview");
  await brush([-20, 0, -18]);
  await text("7 chunks · Preview");
  await text("Painted blocks (0)");
  await text("Kept blocks (0)");
  await click("Clear chunk preview", chunkActions);
  await text("0 chunks · Preview");
  await brush([-20, 0, -18], [-4, 0, -18]);
  await text("2 chunks · Preview");
  await click("Add Chunks as Shapes", chunkActions);
  await text("Shapes (2)");
  await wait(`!${chunkActions}`);
  await evaluate(`${canvas}.focus()`);
  await key("z", "KeyZ", 2);
  await text("Shapes (1)");
  await click("Chunk Select");
  await brush([-20, 0, -18], [-4, 0, -18]);
  await text("2 chunks · Preview");
  await key("Enter", "Enter");
  await text("Shapes (2)");
  await text("(-32, -64, -32) through (-1, 319, -17)");
  await wait(`${selectedElementMode} === 'Cube Select'`);
  await wait(`!document.querySelector('.viewport-chunk-status')`);
  await click("Scale");
  await wait(`${canvas}.getAttribute('data-mining-gesture') === 'scale-shape'`);
  await key("Escape", "Escape");
  await wait(`${draftRow("Mining job 2")}.getAttribute('aria-disabled') === 'false'`);
  await selectElement("face");
  await brush([-15, 2, -16.5]);
  await text("Face selected · E to extrude · G to move");
  await key("e", "KeyE");
  await wait(`${canvas}.getAttribute('data-mining-gesture') === 'extrude'`);
  await movePointer([-15, 2, -13]);
  await text("Click to apply");
  await brush([-15, 2, -13]);
  await wait(`${storedDraft}.shapes[1].geometry.kind === 'mesh'`);
  await key("z", "KeyZ", 2);
  await text("(-32, -64, -32) through (-1, 319, -17)");
  await key("z", "KeyZ", 2);
  await text("Shapes (1)");
  await key("Z", "KeyZ", 10);
  await text("(-32, -64, -32) through (-1, 319, -17)");
  await key("z", "KeyZ", 2);
  await text("Shapes (1)");
  await selectElement("cube");
  await brush([0, 1.5, 0]);
  await click("Duplicate");
  await text("Shapes (2)");
  await click("Undo last geometry edit");
  await text("Shapes (1)");
  await brush([0, 1.5, 0]);
  await rightClick([0, 1.5, 0]);
  await menuItem("Duplicate");
  await text("Shapes (2)");
  await key("z", "KeyZ", 2);
  await text("Shapes (1)");
  await brush([0, 1.5, 0]);
  await rightClick([0, 1.5, 0]);
  await menuItem("Remove Cube");
  await text("Shapes (0)");
  assert.equal(await evaluate(`!!${draftRow("Mining job 2")}`), true);
  assert.equal(await evaluate(`!!${btn("Review Mine job")}`), false);
  await key("z", "KeyZ", 2);
  await text("Shapes (1)");
  // Keep the draft-picking check clear of the turtles' interactive HTML labels.
  await click("Edit cube 1");
  await field("Min X", -12);
  await field("Min Z", 8);
  await click("Save cube changes");

  await click("Mine");
  await text("Shapes (0)");
  assert.equal(await evaluate(selectedElementMode), "Face Select");
  await addBox([10, 62, -1], [3, 3, 3]);
  await addBox([0, 62, -1], [1, 1, 1]);
  await addBox([4, 64, 1], [1, 1, 1]);
  await wait(draftRow("Mining job 3"));
  await click("Cursor");
  await mode("object");
  assert.equal(await evaluate(`!!${btn("Mine")}.querySelector('.viewport-mine-add svg')`), true);
  const draftEye = `${draftRow("Mining job 2")}.querySelector('.device-visibility-toggle')`;
  await evaluate(`${draftEye}.click()`);
  await movePointer([-11, 1.5, 9]);
  await wait(`${draftEye}.getAttribute('aria-pressed') === 'false'`);
  assert.equal(await evaluate(`${canvas}.hasAttribute('data-mining-job-hover')`), false);
  await evaluate(`${draftEye}.click()`);
  await movePointer([-11, 1.5, 9]);
  await wait(`${canvas}.hasAttribute('data-mining-job-hover')`);
  assert.equal(await evaluate(`${draftRow("Mining job 3")}.getAttribute('aria-selected')`), "true");
  await movePointer([45, 45, -45]);
  await wait(`!${canvas}.hasAttribute('data-mining-job-hover')`);
  await brush([-11, 1.5, 9]);
  await mode("mining");
  await wait(`${draftRow("Mining job 2")}.getAttribute('aria-selected') === 'true'`);
  await click("Cursor");
  await mode("object");
  await click("Move");
  await wait(`${canvas}.getAttribute('data-mining-gesture') === 'move-shape'`);
  await key("Escape", "Escape");
  await click("Scale");
  await wait(`${canvas}.getAttribute('data-mining-gesture') === 'scale-shape'`);
  await key("Escape", "Escape");
  await brush([-11, 1.5, 9]);
  await mode("mining");
  await wait(`${btn("Add cube")} && !${btn("Add cube")}.disabled`);
  await text("Face selected · E to extrude · G to move");
  await key("g", "KeyG");
  await wait(`${canvas}.getAttribute('data-mining-gesture') === 'move'`);
  await key("Escape", "Escape");
  await wait(`!${canvas}.hasAttribute('data-mining-gesture')`);
  await wait(`${draftRow("Mining job 2")}.getAttribute('aria-disabled') === 'false'`);
  // Blocks display applies to the active area; another area stays visible and pickable.
  await click("Blocks");
  await brush([11, 1.5, 0]);
  await mode("mining");
  await wait(`${draftRow("Mining job 3")}.getAttribute('aria-selected') === 'true'`);
  await text("Face selected · E to extrude · G to move");
  await click("Shape");
  await brush([-11, 1.5, 9]);
  await mode("mining");
  await wait(`${draftRow("Mining job 2")}.getAttribute('aria-selected') === 'true'`);
  await brush(emptyViewport);
  await mode("mining");
  await wait(`${draftRow("Mining job 2")}.getAttribute('aria-selected') === 'false'`);
  await brush([-11, 1.5, 9]);
  await wait(`${draftRow("Mining job 2")}.getAttribute('aria-selected') === 'true'`);
  await click("Cursor");
  await mode("object");

  // Exercise model depth rather than the separate floating-label click path.
  await evaluate(`document.head.append(Object.assign(document.createElement('style'), {
    id: 'smoke-hide-turtle-labels', textContent: '.turtle-label { pointer-events: none !important }'
  }))`);
  const turtleSelected = (label) =>
    `[...document.querySelectorAll('.turtle-label')].find(button => button.textContent.trim() === ${JSON.stringify(label)})?.getAttribute('aria-pressed')`;
  await movePointer([1, 0, 0]);
  assert.equal(await evaluate(`${canvas}.hasAttribute('data-mining-job-hover')`), false);
  await brush([1, 0, 0]);
  await wait(`${turtleSelected("Boreal")} === 'true'`);
  await mode("object");
  assert.equal(await evaluate(`${draftRow("Mining job 2")}.getAttribute('aria-selected')`), "true");
  await brush([1, 0, 0], [1, 0, 0], 2);
  await wait(`${turtleSelected("Boreal")} === 'false'`);
  await brush([3, 0, 0]);
  await mode("mining");
  await wait(`${draftRow("Mining job 3")}.getAttribute('aria-selected') === 'true'`);
  assert.equal(await evaluate(turtleSelected("Scout")), "false");
  await evaluate(`document.getElementById('smoke-hide-turtle-labels').remove()`);
  await click("Cursor");
  await mode("object");
  await brush([-11, 1.5, 9]);
  await wait(`${draftRow("Mining job 2")}.getAttribute('aria-selected') === 'true'`);
  await mode("mining");
  assert.equal(await evaluate(`${storedDraft}.id`), firstQuickId);
  await text("(-12, 62, 8) through (-10, 64, 10)");
  assert.deepEqual(
    await evaluate(`[...${explorerTree}.querySelectorAll('[data-mining-draft-id]')].map(row => row.textContent.trim())`),
    ["Mining job 1", "Mining job 2", "Mining job 3"],
  );
  const deviceSelection = `[...${explorerTree}.querySelectorAll('[data-device-id][aria-selected="true"]')].map(row => row.dataset.deviceId)`;
  const selectedBefore = await evaluate(deviceSelection);
  const draftMenu = (name) =>
    `document.querySelector('[role="menu"][aria-label="Draft ${name}"]')`;
  await evaluate(`${draftRow("Mining job 1")}.focus()`);
  await key("F10", "F10", 8);
  await wait(`${draftMenu("Mining job 1")}?.contains(document.activeElement)`);
  await key("ArrowUp", "ArrowUp");
  assert.equal(await evaluate(`${draftMenu("Mining job 1")}.contains(document.activeElement)`), true);
  assert.deepEqual(await evaluate(deviceSelection), selectedBefore);
  await key("Escape", "Escape");
  await wait(`!${draftMenu("Mining job 1")} && document.activeElement === ${draftRow("Mining job 1")}`);
  await evaluate(`${draftRow("Mining job 2")}.focus()`);
  await key("End", "End");
  await wait(`document.activeElement === ${draftRow("Mining job 3")}`);
  assert.equal(await evaluate(`${draftRow("Mining job 2")}.getAttribute('aria-selected')`), "true");
  await key("Enter", "Enter");
  await text("(10, 62, -1) through (12, 64, 1)");
  assert.deepEqual(await evaluate(deviceSelection), selectedBefore);
  const rowPoint = await explorerRowPoint(draftRow("Mining job 3"), 28);
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", ...rowPoint });
  await rightClickAt(rowPoint);
  await wait(`document.querySelector('[role="menu"][aria-label="Draft Mining job 3"]')`);
  await key("Escape", "Escape");
  await wait(`!document.querySelector('[role="menu"][aria-label="Draft Mining job 3"]')`);
  await evaluate(`${draftRow("Mining job 3")}.focus()`);
  await key("F10", "F10", 8);
  await wait(`${draftMenu("Mining job 3")}?.contains(document.activeElement)`);
  await key("ArrowDown", "ArrowDown");
  await wait(`document.activeElement.getAttribute('role') === 'menuitem'`);
  await key("Enter", "Enter");
  await wait(`!${draftRow("Mining job 3")}`);
  await wait(`${explorerTree}.contains(document.activeElement)`);
  assert.deepEqual(await evaluate(deviceSelection), selectedBefore);
  await mode("mining");
  await text("Select a mining area or press Shift+A to add one.");
  assert.equal(await evaluate(`!!${draftRow("Mining job 2")}`), true);

  // Load two holes and a loose wire, block exit/review, then repair in Mining Mode.
  await evaluate(`(() => {
    const store = ${storedDrafts};
    const draft = store.drafts.find(job => job.id === ${JSON.stringify(firstQuickId)});
    const vertices = [
      [-1, 62, -1], [2, 62, -1], [2, 65, -1], [-1, 65, -1],
      [-1, 62, 2], [2, 62, 2], [2, 65, 2], [-1, 65, 2], [-3, 60, -3],
    ].map(([x, y, z]) => ({ x, y, z }));
    draft.shapes[0].geometry = { kind: 'mesh', vertices, wires: [[0, 8]], faces: [
      [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7],
    ].map(vertices => ({ vertices })) };
    store.rememberedId = draft.id;
    localStorage.setItem('mining-drafts:' + JSON.stringify([location.origin, "1", "4", "minecraft:overworld"]), JSON.stringify(store));
  })()`);
  await loadPage("Page.reload");
  await text("Boreal");
  await mode("object");
  await wait(`${draftRow("Mining job 2")}?.getAttribute('aria-selected') === 'true'`);
  await toggleMiningMode();
  await mode("mining");
  await clickExplorerRow(deviceRow(9));
  await text("Close the yellow boundaries before leaving Mining Mode.");
  await clickExplorerRow(jobRow(103));
  await mode("mining");
  assert.equal(await evaluate(`${draftRow("Mining job 2")}.getAttribute('aria-selected')`), "true");
  assert.equal(await evaluate(`${jobRow(103)}.getAttribute('aria-selected')`), "false");
  assert.equal(await evaluate(`${deviceRow(9)}.getAttribute('aria-selected')`), "false");
  await clickExplorerRow(deviceRow(9), 2);
  await wait(`${deviceRow(9)}.getAttribute('aria-selected') === 'true'`);
  await mode("mining");
  await toggleMiningMode();
  await mode("mining");
  await text("Close the yellow boundaries before leaving Mining Mode.");
  assert.equal(await evaluate(`!!${btn("Review Mine job")}`), false);
  await click("Fill hole");
  await wait(`${storedDraft}.shapes[0].geometry.faces.length === 5`);
  await click("Remove loose wires");
  await wait(`!${storedDraft}.shapes[0].geometry.wires?.length`);
  await click("Fill hole");
  await wait(`${storedDraft}.shapes[0].geometry.faces.length === 6`);
  await toggleMiningMode();
  await mode("object");

  // Restoring defaults does not turn an edited, unpublished draft into a reusable placeholder.
  await click("Mine");
  await wait(`${storedDraft}.name === 'Mining job 3'`);
  const editedEmptyId = await evaluate(`${storedDraft}.id`);
  await toggleUnmapped();
  await wait(`!${storedDraft}.include_unmapped`);
  await toggleUnmapped();
  await wait(`${storedDraft}.include_unmapped && ${storedDraft}.edited`);
  await clickDraft("Mining job 1");
  await wait(`${storedDraft}.id === ${JSON.stringify(earlierDraft)}`);
  await click("Mine");
  await wait(`${storedDraft}.name === 'Mining job 4'`);
  assert.equal(await evaluate(`${storedDrafts}.drafts.some(job => job.id === ${JSON.stringify(editedEmptyId)} && job.edited && !job.shapes.length)`), true);
  assert.equal((await mutations()).length, mutationCount);
  await evaluate(`window.staleMiningReads = {}; window.authExpirations = 0;
    window.addEventListener('cc-auth-expired', () => window.authExpirations++)`);
  await click("Refresh mining data");
  await wait(`Object.keys(window.staleMiningReads).length === 2`);
  await evaluate(`document.cookie = 'cc_csrf=replacement-session; path=/';
    Object.values(window.staleMiningReads).forEach(release => release());
    new Promise(resolve => setTimeout(resolve, 150))`, true);
  assert.equal(await evaluate("window.authExpirations"), 0);
  assert.equal(await evaluate(`document.querySelector('.mining-draft input').value`), "Mining job 4");

  // Context actions operate on selected drafts or finished jobs in one step.
  await evaluate(`(() => {
    const store = ${storedDrafts};
    store.drafts.push(...Array.from({ length: 7 }, (_, index) => ({
      id: 'batch-draft-' + index,
      name: 'Batch draft ' + (index + 1),
      shapes: [{
        id: 'batch-shape-' + index,
        geometry: {kind: 'box', lower: {x: index, y: 62, z: 0}, upper: {x: index, y: 63, z: 0}},
        block_types: null,
      }],
      painted: [], keep: [], include_unmapped: true,
    })));
    store.rememberedId = null;
    localStorage.setItem('mining-drafts:' + JSON.stringify([location.origin, "1", "4", "minecraft:overworld"]), JSON.stringify(store));
    const jobs = JSON.parse(sessionStorage.getItem('mining-jobs'));
    jobs.push(...['completed', 'cancelled', 'running'].map((status, index) => ({
      id: 301 + index, kind: index === 1 ? 'quarry' : 'mine', computer_id: 7,
      home: {x: 0, y: 63, z: 0}, status, reason: '', total: 5, mined: 0, skipped: 0,
    })));
    sessionStorage.setItem('mining-jobs', JSON.stringify(jobs));
  })()`);
  await loadPage("Page.reload");
  await text("Boreal");
  await searchExplorer("Batch draft");
  await clickExplorerRow(draftRow("Batch draft 1"));
  await clickExplorerRow(draftRow("Batch draft 6"), 8);
  await wait(`${draftRow("Batch draft 6")}.getAttribute('aria-selected') === 'true'`);
  await evaluate(`${draftRow("Batch draft 6")}.focus()`);
  await key("F10", "F10", 8);
  await menuItem("Delete 6 Drafts");
  await wait(`!${draftRow("Batch draft 1")} && !${draftRow("Batch draft 6")}`);
  await wait(`${storedDrafts}.drafts.filter(draft => draft.name.startsWith('Batch draft')).map(draft => draft.name).join(',') === 'Batch draft 7'`);
  await wait(`${explorerTree}.contains(document.activeElement)`);

  await searchExplorer("job #30");
  await clickExplorerRow(jobRow(301));
  await clickExplorerRow(jobRow(303), 8);
  await wait(`${jobRow(303)}.getAttribute('aria-selected') === 'true'`);
  await evaluate(`${jobRow(302)}.focus()`);
  await key("F10", "F10", 8);
  await menuItem("Remove 2 Jobs from Explorer");
  await wait(`!${jobRow(301)} && !${jobRow(302)}`);
  assert.equal(await evaluate(`${jobRow(303)}.getAttribute('aria-selected')`), "true");
  assert.equal((await mutations()).length, mutationCount);

  await loadPage("Page.reload");
  await text("Boreal");
  await searchExplorer("job #30");
  await wait(jobRow(303));
  assert.equal(await evaluate(`!!(${jobRow(301)} || ${jobRow(302)})`), false);
  assert.equal(await evaluate(`JSON.parse(sessionStorage.getItem('mining-jobs')).filter(job => [301, 302].includes(job.id)).length`), 2);

  // Batch assignment uses one named turtle per reviewed area and keeps unassigned areas editable.
  await evaluate(`(() => {
    const store = ${storedDrafts};
    for (let index = 1; index <= 3; index++) {
      const x = 20 + index;
      store.drafts.push({
        id: 'assignment-area-' + index,
        name: 'Assignment area ' + index,
        shapes: [{id: 'assignment-shape-' + index, geometry: {
          kind: 'box', lower: {x, y: 62, z: 0}, upper: {x, y: 63, z: 0}
        }, block_types: null}],
        painted: [], keep: [], include_unmapped: true
      });
    }
    store.rememberedId = null;
    localStorage.setItem('mining-drafts:' + JSON.stringify([location.origin, "1", "4", "minecraft:overworld"]), JSON.stringify(store));
    sessionStorage.setItem('batch-assignment', 'true');
    sessionStorage.setItem('mining-jobs', '[]');
  })()`);
  await loadPage("Page.reload");
  await searchExplorer("Assignment area");
  await clickExplorerRow(draftRow("Assignment area 1"));
  await clickExplorerRow(draftRow("Assignment area 3"), 8);
  const batchPanel = `document.querySelector('[aria-label="Assign turtles to mining areas"]')`;
  const assignmentRow = (i) => `[...${batchPanel}.querySelectorAll('fieldset')].find(row => row.querySelector('legend').textContent === 'Assignment area ${i}')`;
  const assignmentPick = (i) => `(${assignmentRow(i)}).querySelector('select')`;
  await wait(`${batchPanel} && !!(${assignmentRow(3)}) && ${assignmentPick(1)}.options.length === 4`);
  assert.equal(await evaluate(`${assignmentPick(1)}.querySelector('[value="8"]').textContent.includes('Controller update required')`), true);
  const beforeBatch = (await mutations()).length;
  await click("Suggest turtle", `(${assignmentRow(1)})`);
  await text("Mapped air approach to a target");
  assert.equal(await evaluate(`${assignmentPick(1)}.value`), "");
  await click("Use Scout (#9)", `(${assignmentRow(1)})`);
  await wait(`${assignmentPick(1)}.value === '9'`);
  assert.equal(await evaluate(`${assignmentPick(2)}.querySelector('[value="9"]').disabled`), true);
  await field("Named turtle", 7, "select", `(${assignmentRow(2)})`);
  assert.equal(await evaluate(`${assignmentPick(3)}.value`), "");
  await click("Review assignments");
  await text("Review 2 Mine jobs");
  await evaluate("window.moveMiningTurtle(2)");
  await text("An area or turtle changed. Review the assignments again.");
  assert.equal(await evaluate(`${btn("Confirm and start 2 jobs")}.disabled`), true);
  assert.deepEqual((await mutations()).slice(beforeBatch).map(({ route }) => route), ["/mining/access-preview"]);
  await searchExplorer("");
  await click("Review assignments");
  await click("Confirm and start 2 jobs");
  await text("Fixture turtle lost readiness before starting");
  await wait(`!${draftRow("Assignment area 1")} && !${draftRow("Assignment area 2")} && ${draftRow("Assignment area 3")}`);
  const batchRequests = (await mutations()).slice(beforeBatch);
  assert.deepEqual(batchRequests.map(({ route }) => route), [
    "/mining/access-preview", "/mining/jobs", "/mining/jobs/101/control",
    "/mining/jobs", "/mining/jobs/102/control",
  ]);
  const created = batchRequests.filter(({ route }) => route === "/mining/jobs");
  assert.deepEqual(created.map(({ body }) => [body.computer_id, body.expected_home.x, body.selection.cuboids[0].lower.x]), [
    [9, 3, 21], [7, 2, 22],
  ]);
  assert.ok(created.every(({ body }) => !("confirmed_access" in body)));
  await text("Running");
  await text("Paused · Not started");

  // Both focus gestures should frame the hovered shape in either selection mode.
  await evaluate(`(() => {
    const store = ${storedDrafts};
    store.drafts = [{
      id: 'focus-draft', name: 'Focus area', painted: [], keep: [], include_unmapped: true,
      shapes: [{id: 'focus-cube', block_types: null, geometry: {
        kind: 'box', lower: {x:18, y:62, z:-9}, upper: {x:20, y:64, z:-7}
      }}]
    }];
    store.rememberedId = null;
    localStorage.setItem('mining-drafts:' + JSON.stringify([location.origin, "1", "4", "minecraft:overworld"]), JSON.stringify(store));
    sessionStorage.setItem('mining-jobs', '[]');
  })()`);
  const shapeHover = `${canvas}.hasAttribute('data-mining-face-hover')`;
  for (const [selectionMode, gesture] of [
    ["cube", "double-click"], ["cube", "numpad"], ["face", "double-click"], ["face", "numpad"],
  ]) {
    await loadPage("Page.reload");
    await clickDraft("Focus area");
    await mode("mining");
    await selectElement(selectionMode);
    await movePointer([0, 0, 0]);
    await wait(`!${shapeHover}`);
    const point = await movePointer([19, 0, -8]);
    await wait(shapeHover);
    if (gesture === "numpad") {
      await key(".", "NumpadDecimal");
    } else {
      for (const clickCount of [1, 2]) {
        await send("Input.dispatchMouseEvent", { type: "mousePressed", ...point, button: "left", buttons: 1, clickCount });
        await send("Input.dispatchMouseEvent", { type: "mouseReleased", ...point, button: "left", clickCount });
      }
    }
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 0, y: 0 });
    await wait(`!${shapeHover}`);
    await evaluate(`new Promise(resolve => setTimeout(resolve, 900))`, true);
    const center = await screen([0, 0, 0]);
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: center.x + 60, y: center.y });
    await wait(shapeHover);
  }

  await loadPage("Page.reload");
  await mode("object");
  await wait(`document.querySelector('.world-footer')?.textContent.includes('Blocks: 2') && !document.querySelector('.viewport-loading')`);
  const focusedBlock = `document.querySelector('.block-tooltip:not([hidden])')?.dataset.block`;
  await movePointer([18, 0.5, -18]);
  await wait(`${focusedBlock} === '18,63,-18'`);
  await key(".", "NumpadDecimal");
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 0, y: 0 });
  await wait(`!${focusedBlock}`);
  await movePointer([0, 0, 0]);
  await wait(`${focusedBlock} === '18,63,-18'`);

  await loadPage("Page.reload");
  await mode("object");
  const scoutLabel = `document.querySelector('.turtle-label[data-turtle-id="9"]:enabled')`;
  await wait(`${scoutLabel} && !document.querySelector('.viewport-loading')`);
  const labelPoint = await evaluate(`(() => {
    const { left, top, width, height } = ${scoutLabel}.getBoundingClientRect();
    return {x: left + width / 2, y: top + height / 2};
  })()`);
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", ...labelPoint });
  await key(".", "NumpadDecimal");
  await wait(`${scoutLabel}.getAttribute('aria-pressed') === 'true'`);
  console.log(
    "Mining browser smoke passed: batch assignment, mixed selection, bulk controls and removal, viewport editing and history, chunk preview, hovered framing, Search, Quarry, recovery, and exact mining payloads",
  );
} catch (error) {
  console.error(
    await evaluate(
      `document.querySelector('.selected-device-diagnostics')?.textContent`,
    ).catch(() => ""),
  );
  throw error;
} finally {
  socket.close();
  await fetch(`${debuggerUrl}/json/close/${tab.id}`);
}
