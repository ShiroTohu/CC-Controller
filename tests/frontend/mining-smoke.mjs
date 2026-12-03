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
    if (route === "/mining/turtles")
      return Response.json([
        { computer_id: 7, ready: true, reason: null },
        { computer_id: 8, ready: false, reason: "Controller update required" },
      ]);
    if (route === "/mining/jobs" && !body) return Response.json(saved);
    if (route === "/mining/access-preview") {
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
  const { result } = await send("Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise,
  });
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
  await wait(
    `${button} && !${button}.disabled && ${button}.getAttribute('aria-disabled') !== 'true'`,
  );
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
const mode = (value) =>
  wait(`document.querySelector('[aria-label="Mining mode"]')?.value === ${JSON.stringify(value)}`);
async function key(key, code, modifiers = 0) {
  await send("Input.dispatchKeyEvent", { type: "keyDown", key, code, modifiers });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key, code, modifiers });
}
async function toggleMiningMode() {
  await evaluate(`${canvas}.focus()`);
  await key("Tab", "Tab");
}
async function movePointer(position) {
  const xy = await screen(position);
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", ...xy });
  return xy;
}
async function addBox(lower, size) {
  await click("Add cube");
  for (const [axis, index] of [["X", 0], ["Y", 1], ["Z", 2]]) {
    await field(`Min ${axis}`, lower[index]);
    await field(`Size ${axis}`, size[index]);
  }
  await click("Add cube to draft");
}
async function brush(from, to = from) {
  const start = await screen(from);
  const end = await screen(to);
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", ...start });
  await send("Input.dispatchMouseEvent", {
    type: "mousePressed",
    ...start,
    button: "left",
    buttons: 1,
    clickCount: 1,
  });
  await send("Input.dispatchMouseEvent", {
    type: "mouseMoved",
    ...start,
    buttons: 1,
  });
  await send("Input.dispatchMouseEvent", {
    type: "mouseMoved",
    ...end,
    buttons: 1,
  });
  await send("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    ...end,
    button: "left",
    clickCount: 1,
  });
}
async function chunkMenu(at) {
  const position = await screen(at);
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", ...position });
  await send("Input.dispatchMouseEvent", {
    type: "mousePressed",
    ...position,
    button: "right",
    buttons: 2,
    clickCount: 1,
  });
  await send("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    ...position,
    button: "right",
    clickCount: 1,
  });
  await wait(`document.querySelector('[aria-label="Chunk actions"]')`);
}
const menuItem = (label) =>
  `[...document.querySelectorAll('[role="menuitem"]')].find(item => item.textContent.trim() === ${JSON.stringify(label)})`;
const chunkItemDisabled = (label) =>
  evaluate(`${menuItem(label)}.hasAttribute('data-disabled')`);
const selectChunkAction = (label) => evaluate(`${menuItem(label)}.click()`);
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
  assert.equal(
    await evaluate(
      `document.querySelector('[aria-label="Filter blocks"]').nextElementSibling.getAttribute('aria-label')`,
    ),
    "Mining",
  );
  await click("Filter blocks");
  await text("minecraft:stone");
  await evaluate(
    `[...document.querySelectorAll('.block-type-filter li')].find(row => row.innerText.includes('minecraft:stone')).querySelector('input').click()`,
  );
  await click("Mine");
  await mode("object");
  await click("New mining job");
  await mode("edit");
  await text("Shapes (0)");
  await wait(`document.querySelector('.viewport-mining-tools')?.offsetHeight > 0`);
  await click("Blocks");
  await click("Shape");
  await evaluate(`document.querySelector('.mining-draft input').focus()`);
  await key("Tab", "Tab");
  await mode("edit");
  await toggleMiningMode();
  await mode("object");
  assert.equal(await evaluate(`!!document.querySelector('.viewport-mining-tools')`), false);
  await toggleMiningMode();
  await mode("edit");
  await click("Add cube");
  await field("Min X", -8);
  await field("Size Y", 2);
  await click("Copy viewport filter");
  await text("Selected types: minecraft:stone");
  await brush([29, 0.5, -18]);
  await text("Painted blocks (0)");
  await click("Add cube to draft");
  await click("Filter blocks");
  await click("Show all blocks");
  await click("Mining");
  await mode("object");
  await toggleMiningMode();
  await mode("edit");
  await click("Edit cube 1");
  await text("Selected types: minecraft:stone");
  await click("Eyedropper");
  await brush([29, 0.5, -18]);
  await text("Selected types: minecraft:stone, minecraft:dirt");
  await text("Painted blocks (0)");
  await click("Save cube changes");
  await text("(-8, 62, -1) through (-6, 63, 1)");
  const cutEdge = [-7, 0.5, 1.5];
  await movePointer(cutEdge);
  await key("r", "KeyR", 2);
  await text("1 X cut");
  const edge = await screen(cutEdge);
  await send("Input.dispatchMouseEvent", {
    type: "mouseWheel", ...edge, deltaY: -100, deltaX: 0,
  });
  await text("2 X cuts");
  assert.equal(await evaluate(`!!${btn("Review Mine job")}`), false);
  await brush(cutEdge);
  await text("Shapes (3)");
  await text("(-8, 62, -1) through (-8, 63, 1)");
  await click("Undo last geometry edit");
  await text("Shapes (1)");
  await click("Select shape 1");
  await brush([-7, 0.5, 0]);
  await text("E to extrude");
  await key("e", "KeyE");
  await key("y", "KeyY");
  await movePointer([-7, 2.5, 0]);
  await text("Grid move: 0, 2, 0");
  assert.equal(await evaluate(`!!${btn("Review Mine job")}`), false);
  await brush([-7, 2.5, 0]);
  await text("Custom shape 1");
  await click("Add cube");
  await field("Min X", 20);
  await click("Add cube to draft");
  await text("Shapes (2)");
  await click("Edit cube 2");
  await field("Min Z", -2);
  await click("Save cube changes");
  await text("(20, 62, -2) through (22, 64, 0)");
  await click("Add cube");
  await click("Add cube to draft");
  await click("Remove shape 3");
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
  await text("Paused · Not started");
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
  await click("Mining");
  await mode("object");
  assert.equal(
    await evaluate(`document.querySelector('.mining-draft input').value`),
    "Mining job 1",
    "Restored the original editable draft after a failed Resume",
  );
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
  await mode("edit");
  const draftOption = (name) =>
    evaluate(`[...document.querySelector('.mining-draft select').options].find(option => option.text === ${JSON.stringify(name)}).value`);
  const searchDraft = await draftOption("Mining job 2");
  const earlierDraft = await draftOption("Mining job 1");
  await toggleMiningMode();
  await mode("object");
  await toggleMiningMode();
  await mode("edit");
  assert.equal(await evaluate(`document.querySelector('.mining-draft select').value`), searchDraft);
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
  await field("Editable mining job", earlierDraft, "select");
  await text("Custom shape 1");
  await field("Editable mining job", searchDraft, "select");
  await text("Shapes (3)");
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
  console.log(
    "Mining browser smoke passed: scoped draft controls, Loop Cut, extrusion, exact Search/Quarry, corridor approval, and job recovery",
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
