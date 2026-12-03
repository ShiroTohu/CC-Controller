// Run with a Vite web server and Chromium with --remote-debugging-port=19222.
import assert from "node:assert/strict";

const web = process.env.SMOKE_WEB || "http://127.0.0.1:15173";
const debuggerUrl = process.env.SMOKE_DEBUGGER || "http://127.0.0.1:19222";

function installFixture() {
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
    requests.push({ route, query: Object.fromEntries(url.searchParams), body });
    sessionStorage.setItem("mining-requests", JSON.stringify(requests));
    const saved = JSON.parse(sessionStorage.getItem("mining-jobs") || "[]");
    if (route === "/mining/turtles")
      return Response.json([
        { computer_id: 7, ready: true, reason: null },
        { computer_id: 8, ready: false, reason: "Controller update required" },
      ]);
    if (route === "/mining/jobs" && !body) return Response.json(saved);
    if (route === "/mining/jobs") {
      const job = {
        id: 101,
        computer_id: body.computer_id,
        home: body.expected_home,
        status: "paused",
        reason: "Not started",
        total: 5,
        mined: 0,
        skipped: 0,
      };
      sessionStorage.setItem("mining-jobs", JSON.stringify([job]));
      return Response.json(job);
    }
    const [job] = saved;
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
    sessionStorage.setItem("mining-jobs", JSON.stringify([job]));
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
    const timer = setTimeout(() => reject(new Error("Page did not finish loading")), 15000);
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
const btn = (label) =>
  `[...document.querySelectorAll('button')].find((button) => (button.getAttribute('aria-label') || button.textContent.trim()) === ${JSON.stringify(label)})`;
const click = async (label) => {
  await wait(
    `${btn(label)} && !${btn(label)}.disabled && ${btn(label)}.getAttribute('aria-disabled') !== 'true'`,
  );
  await evaluate(`${btn(label)}.click()`);
};
const field = (label, value, tag = "input") =>
  evaluate(`(() => {
  const element = [...document.querySelectorAll('label')].find(label =>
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
async function brush(from, to = from) {
  const screen = (position) =>
    evaluate(`(() => {
    const {left, top, width, height} = document.querySelector('.viewport-scene canvas').getBoundingClientRect();
    const [x, y, z] = ${JSON.stringify(position)};
    const depth = Math.sqrt(7500) - (x + y + z) / Math.sqrt(3);
    const scale = height / (2 * Math.tan(75 * Math.PI / 360) * depth);
    return {x: left + width / 2 + (x-z) / Math.sqrt(2) * scale,
            y: top + height / 2 - (-x+2*y-z) / Math.sqrt(6) * scale};
  })()`);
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
  await click("Add cube");
  await field("Min X", -8);
  await field("Size Y", 2);
  await click("Copy viewport filter");
  await text("Selected types: minecraft:stone");
  await brush([29, 0.5, -18]);
  await text("Painted blocks (0)");
  await click("Filter blocks");
  await click("Show all blocks");
  await click("Mining");
  await text("Selected types: minecraft:stone");
  await click("Eyedropper");
  await brush([29, 0.5, -18]);
  await text("Selected types: minecraft:stone, minecraft:dirt");
  await text("Painted blocks (0)");
  await click("Add cube to draft");
  await text("(-8, 62, -1) through (-6, 63, 1)");
  await click("Add cube");
  await field("Min X", 20);
  await click("Add cube to draft");
  await text("Cubes (2)");
  await click("Edit cube 2");
  await field("Min Z", -2);
  await click("Save cube changes");
  await text("(20, 62, -2) through (22, 64, 0)");
  await click("Add cube");
  await click("Add cube to draft");
  await click("Remove cube 3");
  await text("Cubes (2)");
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
  assert.equal((await mutations()).length, 0);
  await click("Confirm and start");
  await text("Job #101 was saved, but starting it was not confirmed");
  await text("Paused · Not started");
  const [create, resume] = await mutations();
  assert.deepEqual(create.body, {
    computer_id: 7,
    expected_home: { x: 0, y: 63, z: 0 },
    selection: {
      cuboids: [
        {
          lower: { x: -8, y: 62, z: -1 },
          upper: { x: -6, y: 63, z: 1 },
          block_types: ["minecraft:stone", "minecraft:dirt"],
        },
        {
          lower: { x: 20, y: 62, z: -2 },
          upper: { x: 22, y: 64, z: 0 },
          block_types: null,
        },
      ],
      painted: [
        { x: 18, y: 63, z: -18, block_type: "minecraft:stone" },
        { x: 29, y: 63, z: -18, block_type: "minecraft:dirt" },
      ],
      keep: [{ x: 18, y: 63, z: -18 }],
      include_unmapped: false,
    },
  });
  assert.deepEqual(resume.body, { action: "resume" });
  await loadPage("Page.reload");
  await text("Boreal");
  await click("Mining");
  await text("Paused · Not started");
  await click("Resume");
  await text("Running");
  assert.equal(
    (await mutations()).filter((row) => row.route === "/mining/jobs").length,
    1,
  );
  await click("Pause");
  await text("Paused");
  await click("Cancel");
  await text("Cancelled");
  assert.ok(
    (await requests()).every(
      (row) =>
        row.query.world_id === "4" &&
        row.query.dimension === "minecraft:overworld",
    ),
  );
  console.log(
    "Mine browser smoke passed: drafts, visible picking, scoped confirmation, failed resume recovery and job controls",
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
