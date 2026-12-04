"use strict";

// Execute the actual renderer against an in-memory DOM/IPC surface. No Electron
// window, desktop input, user profile, API Key, network or artwork is accessed.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.resolve(__dirname, "..");
const noop = () => {};

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function createHarness({ hitRegions = true } = {}) {
  const flags = { captureThrows: false, releaseThrows: false };
  const captured = new Set();
  const callbacks = new Map();
  const windowListeners = new Map();
  const raf = [];
  const timers = new Map();
  const calls = { begin: [], move: [], end: [], regions: [] };
  let nextTimer = 0;
  let begin = async requestId => ({ requestId });

  class Node {
    constructor(id = "") {
      this.id = id;
      this.children = [];
      this.listeners = new Map();
      this.dataset = {};
      this.textContent = "";
      this.style = { setProperty: noop };
      const classes = new Set(["bubble", "petMenu"].includes(id) ? ["hidden"] : []);
      this.classList = {
        add: (...names) => names.forEach(name => classes.add(name)),
        remove: (...names) => names.forEach(name => classes.delete(name)),
        contains: name => classes.has(name),
        toggle(name, force) {
          const enabled = force === undefined ? !classes.has(name) : Boolean(force);
          if (enabled) classes.add(name); else classes.delete(name);
          return enabled;
        }
      };
    }
    append(...nodes) { this.children.push(...nodes); }
    appendChild(node) { this.append(node); return node; }
    remove() {}
    addEventListener(type, callback) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(callback);
    }
    getContext() { return { save: noop, restore: noop, clearRect: noop, drawImage: noop }; }
    getBoundingClientRect() {
      if (this.id === "pet") return { left: 14, top: 82, width: 192, height: 208 };
      if (this.id === "bubble") return { left: 6, top: 3, width: 292, height: 95 };
      return { left: 9, top: 80, width: 286, height: 250 };
    }
    setPointerCapture(id) {
      if (flags.captureThrows) throw new Error("NotFoundError: no active pointer");
      captured.add(id);
    }
    hasPointerCapture(id) { return captured.has(id); }
    releasePointerCapture(id) {
      if (flags.releaseThrows) throw new Error("Pointer already left native host");
      captured.delete(id);
    }
  }

  const nodes = new Map();
  const getNode = id => {
    if (!nodes.has(id)) nodes.set(id, new Node(id));
    return nodes.get(id);
  };
  getNode("petCanvas").width = 192;
  getNode("petCanvas").height = 208;
  const listen = name => callback => callbacks.set(name, callback);
  const api = {
    getSettings: async () => ({ apiKey: "", autoTalk: false, liveliness: "quiet" }),
    onAIEvent: listen("ai"), onPetMessage: listen("message"),
    onSettingsChanged: listen("settings"), onCursor: listen("cursor"),
    onDragMotion: listen("motion"), onDragReleased: listen("released"),
    beginPetDrag(requestId) { calls.begin.push(requestId); return begin(requestId); },
    dragPet: requestId => calls.move.push(requestId),
    endPetDrag: requestId => calls.end.push(requestId),
    movePet: noop, chat: noop, showChat: noop
  };
  if (hitRegions) api.setHitRegions = regions => calls.regions.push(regions);
  const window = {
    zeroTwoAPI: api,
    addEventListener(type, callback) {
      if (!windowListeners.has(type)) windowListeners.set(type, []);
      windowListeners.get(type).push(callback);
    }
  };
  const context = vm.createContext({
    console, window,
    document: { getElementById: getNode, createElement: () => new Node(), createTextNode: text => ({ textContent: text }) },
    performance: { now: () => 1000, timeOrigin: 100 },
    Image: class { set src(value) { this.source = value; } },
    requestAnimationFrame(callback) { raf.push(callback); return raf.length; },
    setTimeout(callback) { const id = ++nextTimer; timers.set(id, callback); return id; },
    clearTimeout(id) { timers.delete(id); }
  });
  vm.runInContext(fs.readFileSync(path.join(root, "src", "pet.js"), "utf8") + `
globalThis.pointerQA = {
  state: () => drag ? { ...drag } : null,
  current: () => current
};
`, context, { filename: "pet.js" });

  function emit(listeners, type, values = {}) {
    const event = { type, button: 0, pointerId: 1, preventDefault: noop, ...values };
    return Promise.all((listeners.get(type) || []).map(callback => callback(event)));
  }
  return {
    flags, calls, captured, callbacks, windowListeners,
    pet: getNode("pet"),
    state: () => context.pointerQA.state(),
    current: () => context.pointerQA.current(),
    beginWith(callback) { begin = callback; },
    emitPet: (type, values) => emit(getNode("pet").listeners, type, values),
    emitWindow: (type, values) => emit(windowListeners, type, values),
    emitAPI(name, value) { return callbacks.get(name)?.(value); },
    async boot() {
      // Let the renderer's async init finish without running its life timers.
      await Promise.resolve(); await Promise.resolve();
    },
    flushFrame() { for (const callback of raf.splice(0)) callback(1000); }
  };
}

function assertReleased(qa, message) {
  assert.equal(qa.state(), null, message);
  assert.equal(qa.pet.classList.contains("dragging"), false, message);
}

async function run() {
  {
    const qa = createHarness(); await qa.boot(); qa.flushFrame();
    assert.equal(qa.calls.regions.length, 1);
    assert.equal(qa.calls.regions[0].length, 1, "non-interactive bubble must not become a hit region");
    assert.equal(qa.calls.regions[0][0].x, 14);
    assert.equal(qa.calls.regions[0][0].width, 192);
    qa.flags.captureThrows = true;
    await qa.emitPet("pointerdown");
    assertReleased(qa, "capture failure must not strand renderer drag state");
    assert.equal(qa.calls.begin.length, 0, "capture failure must not start a main-process drag");
  }
  for (const reply of [null, { requestId: "different-request" }]) {
    const qa = createHarness(); qa.beginWith(async () => reply);
    await qa.emitPet("pointerdown");
    assertReleased(qa, "invalid start acknowledgement must clean up drag");
    assert.deepEqual(qa.calls.end, ["drag-100-1"]);
    assert.equal(qa.captured.size, 0);
  }
  {
    const qa = createHarness(); qa.beginWith(async () => { throw new Error("IPC unavailable"); });
    await qa.emitPet("pointerdown");
    assertReleased(qa, "start rejection must clean up drag");
  }
  {
    const qa = createHarness({ hitRegions: false }); await qa.boot();
    await qa.emitPet("pointerdown");
    assert.equal(qa.state().requestId, "drag-100-1");
    assert.equal(qa.captured.has(1), true);
    await qa.emitWindow("blur");
    assert.equal(qa.state().requestId, "drag-100-1", "non-activating overlay blur is not a mouse release");
    assert.equal(qa.windowListeners.has("blur"), false, "renderer must not restore blur-based drag cancellation");
    await qa.emitPet("pointermove");
    assert.deepEqual(qa.calls.move, ["drag-100-1"]);
    qa.emitAPI("motion", { requestId: "stale", moved: true, direction: "right" });
    assert.equal(qa.state().moved, false);
    qa.emitAPI("motion", { requestId: "drag-100-1", moved: true, direction: "left" });
    assert.equal(qa.state().moved, true);
    assert.equal(qa.current(), "runLeft");
    await qa.emitPet("pointercancel", { pointerId: 78 });
    assert(qa.state(), "a different pointer must not release the active drag");
    await qa.emitPet("pointerup");
    assertReleased(qa, "normal release must clear drag state");
    assert.equal(qa.captured.size, 0);
    assert.equal(qa.current(), "victory", "retain the Zero Two drop reaction");
    assert.deepEqual(qa.calls.end, ["drag-100-1"]);
  }
  {
    const qa = createHarness(); await qa.emitPet("pointerdown", { pointerId: 7 });
    await qa.emitPet("lostpointercapture", { pointerId: 8 });
    assert(qa.state(), "another pointer's capture loss must be ignored");
    await qa.emitPet("lostpointercapture", { pointerId: 7 });
    assert(qa.state(), "stale capture-loss event must not cancel still-captured pointer");
    qa.captured.delete(7);
    await qa.emitPet("lostpointercapture", { pointerId: 7 });
    assertReleased(qa, "matching capture loss must release drag");
  }
  for (const rejectOld of [false, true]) {
    const qa = createHarness();
    const pending = new Map();
    qa.beginWith(id => { const item = deferred(); pending.set(id, item); return item.promise; });
    const oldDown = qa.emitPet("pointerdown", { pointerId: 1 });
    await qa.emitPet("pointerup");
    const newDown = qa.emitPet("pointerdown", { pointerId: 2 });
    if (rejectOld) pending.get("drag-100-1").reject(new Error("late IPC failure"));
    else pending.get("drag-100-1").resolve({ requestId: "drag-100-1" });
    await oldDown;
    assert.equal(qa.state().requestId, "drag-100-2", "old async acknowledgement/error must not release new drag");
    assert.equal(qa.pet.classList.contains("dragging"), true);
    assert.equal(qa.captured.has(2), true);
    pending.get("drag-100-2").resolve({ requestId: "drag-100-2" }); await newDown;
    qa.emitAPI("released", { requestId: "drag-100-1" });
    assert.equal(qa.state().requestId, "drag-100-2", "old native release must not end a newer drag");
    qa.emitAPI("released", { requestId: "drag-100-2" });
    assertReleased(qa, "matching native release must clean up drag");
  }
  {
    const qa = createHarness(); const pending = deferred(); qa.beginWith(() => pending.promise);
    const down = qa.emitPet("pointerdown"); await qa.emitPet("pointercancel");
    pending.resolve({ requestId: "drag-100-1" }); await down;
    assertReleased(qa, "late acknowledgement must not revive cancelled drag");
  }
  {
    const qa = createHarness(); await qa.emitPet("pointerdown");
    qa.flags.releaseThrows = true;
    await qa.emitWindow("mouseup");
    assertReleased(qa, "native capture-release error must not prevent state cleanup");
    assert.deepEqual(qa.calls.end, ["drag-100-1"]);
  }
  {
    const qa = createHarness(); await qa.emitPet("pointerdown", { button: 2 });
    assertReleased(qa, "right-button press must not begin drag");
    assert.equal(qa.calls.begin.length, 0);
  }
  console.log("Pointer lifecycle checks passed: capture/start failures, stale async replies, movement/release, pointer cancellation, matched capture loss, non-activating blur, native release isolation and DOM hit-region reporting.");
}

run().catch(error => { console.error(error); process.exitCode = 1; });
