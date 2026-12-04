"use strict";

// Execute the real main-process window/input handlers without opening a window,
// reading a user profile, moving the desktop mouse, or making network requests.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { EventEmitter } = require("node:events");
const root = path.resolve(__dirname, "..");
const handles = new Map();
const events = new Map();
const timers = new Map();
const instances = [];
const appEvents = new Map();
let cursor = { x: 100, y: 100 };
let nextTimer = 0;
const area = { x: 0, y: 0, width: 1920, height: 1080 };
const noop = () => {};
class WindowMock extends EventEmitter {
  constructor(options) {
    super(); this.options = options; this.calls = [];
    this.visible = false; this.topmost = Boolean(options.alwaysOnTop);
    this.bounds = { x: options.x || 0, y: options.y || 0, width: options.width, height: options.height };
    this.webContents = new EventEmitter();
    this.webContents.isDestroyed = () => false;
    this.webContents.send = (channel, data) => this.calls.push({ method: "send", channel, data });
    instances.push(this);
  }
  isDestroyed() { return false; }
  isVisible() { return this.visible; }
  setAlwaysOnTop(value, level) { this.topmost = value; this.calls.push({ method: "setAlwaysOnTop", value, level }); }
  moveTop() { this.calls.push({ method: "moveTop" }); }
  setIgnoreMouseEvents(value, options) { this.ignored = value; this.calls.push({ method: "setIgnoreMouseEvents", value }); assert.equal(options?.forward, false); }
  setBounds(bounds) { this.bounds = { ...bounds }; }
  getBounds() { return { ...this.bounds }; }
  loadFile() { this.calls.push({ method: "loadFile" }); }
  showInactive() { this.visible = true; this.calls.push({ method: "showInactive" }); }
  show() { this.visible = true; this.calls.push({ method: "show" }); }
  focus() { this.calls.push({ method: "focus" }); }
}
const electron = {
  app: {
    disableHardwareAcceleration: noop, commandLine: { appendSwitch: noop }, setName: noop,
    setPath: noop, getPath: () => "C:\\isolated-overlay-test", requestSingleInstanceLock: () => true,
    isReady: () => true, whenReady: () => ({ then: noop }),
    on: (name, callback) => appEvents.set(name, callback)
  },
  BrowserWindow: WindowMock,
  ipcMain: { handle: (name, callback) => handles.set(name, callback), on: (name, callback) => events.set(name, callback) },
  screen: {
    getCursorScreenPoint: () => ({ ...cursor }), getPrimaryDisplay: () => ({ workArea: area }),
    getDisplayMatching: () => ({ workArea: area }), getDisplayNearestPoint: () => ({ workArea: area })
  }
};
const context = {
  console, URL, Buffer, AbortController, process: { argv: [], cwd: () => root }, __dirname: path.join(root, "src"),
  setTimeout(callback, delay) { const id = ++nextTimer; timers.set(id, { callback, delay }); return id; },
  clearTimeout(id) { timers.delete(id); },
  setInterval(callback, delay) { const id = ++nextTimer; timers.set(id, { callback, delay }); return id; },
  clearInterval(id) { timers.delete(id); },
  require(name) {
    if (name === "electron") return electron;
    if (name === "fs") return { readFileSync() { throw new Error("No real product settings may be read by overlay QA."); } };
    if (name.startsWith("./")) return require(path.join(root, "src", name));
    return require(name);
  }
};
vm.runInNewContext(fs.readFileSync(path.join(root, "src", "main.js"), "utf8") +
  "\nglobalThis.overlayQA={createPetWindow,restorePetLayer,updatePetInput,showChat,state:()=>activeDrag};", context);
const qa = context.overlayQA;
qa.createPetWindow();
const pet = instances[0];
assert.equal(pet.options.focusable, false);
assert.equal(pet.options.show, false);
assert.equal(pet.calls.some(call => ["show", "showInactive", "focus"].includes(call.method)), false);
pet.emit("ready-to-show");
assert.equal(pet.visible, true);
assert.equal(pet.topmost, true);
assert(pet.calls.some(call => call.method === "moveTop"));
assert(pet.calls.some(call => call.method === "setAlwaysOnTop" && call.value === false), "initial recovery clears the old native z-order group first");
assert(pet.calls.filter(call => call.method === "setAlwaysOnTop" && call.value).every(call => call.level === "pop-up-menu"), "never enter Electron 37's behind-taskbar floating branch");

// Lose visibility/z-order after startup, then simulate the guard tick.
pet.visible = false; pet.topmost = false;
qa.restorePetLayer();
assert.equal(pet.visible, true);
assert.equal(pet.topmost, true);
assert.equal(pet.calls.some(call => ["show", "focus"].includes(call.method)), false);

const x = pet.bounds.x, y = pet.bounds.y;
cursor = { x: x + 2, y: y + 20 }; qa.updatePetInput();
assert.equal(pet.ignored, true, "transparent corner passes through");
// No renderer cursor IPC is emitted or processed between these two points.
cursor = { x: x + 152, y: y + 230 }; qa.updatePetInput();
assert.equal(pet.ignored, false, "native cursor entry wakes input independently of the renderer");
for (let n = 0; n < 10000; n++) {
  cursor = n % 2 ? { x: x + 14, y: y + 82 } : { x: x - 10, y: y - 10 };
  qa.updatePetInput();
  assert.equal(pet.ignored, n % 2 === 0, "input state cannot get stuck after long repeated entries");
}

cursor = { x: x + 150, y: y + 230 };
handles.get("pet:drag-start")({}, { requestId: "drag-a" });
assert.equal(pet.ignored, false);
cursor = { x: 20, y: 20 };
events.get("pet:passthrough")({}, true);
assert.equal(pet.ignored, false, "late renderer pass-through=true is ignored during a drag");
pet.emit("blur");
assert.equal(qa.state().requestId, "drag-a", "non-activating host blur is not a mouse release");
const raiseCount = pet.calls.filter(call => call.method === "moveTop").length;
qa.restorePetLayer();
assert.equal(pet.calls.filter(call => call.method === "moveTop").length, raiseCount, "do not disturb pointer capture by raising during a drag");
events.get("pet:drag-end")({}, { requestId: "drag-a" });
assert.equal(qa.state(), null);
assert.equal(pet.ignored, true);

const regionsEvent = { sender: pet.webContents };
events.get("pet:hit-regions")(regionsEvent, [{ x: 6, y: 3, width: 195, height: 72 }]);
cursor = { x: x + 100, y: y + 40 }; qa.updatePetInput();
assert.equal(pet.ignored, false, "visible bubble receives input");
events.get("pet:hit-regions")({ sender: {} }, []);
qa.updatePetInput();
assert.equal(pet.ignored, false, "another window cannot wipe pet hit regions");
events.get("pet:hit-regions")(regionsEvent, []);
assert.equal(pet.ignored, true, "hidden bubble stops blocking foreground mouse input");
cursor = { x: x + 206, y: y + 289 }; qa.updatePetInput();
assert.equal(pet.ignored, false, "report reset preserves the pet's whole DOM region");

pet.emit("unresponsive");
assert([...timers.values()].some(timer => timer.delay === 5000));
pet.emit("responsive");
assert.equal([...timers.values()].some(timer => timer.delay === 5000), false);
pet.webContents.emit("render-process-gone", {}, { reason: "crashed" });
const crashRecovery = [...timers.values()].find(timer => timer.delay === 400);
assert(crashRecovery, "a crashed renderer gets a bounded recovery task");
crashRecovery.callback();
assert.equal(pet.calls.filter(call => call.method === "loadFile").length, 2);
pet.webContents.emit("did-finish-load");
assert.equal(pet.calls.some(call => ["show", "focus"].includes(call.method)), false);

qa.showChat();
const chat = instances[1];
assert(chat.calls.some(call => call.method === "show"));
assert(chat.calls.some(call => call.method === "focus"));
appEvents.get("before-quit")();
const callsAtQuit = pet.calls.length;
qa.restorePetLayer();
assert.equal(pet.calls.length, callsAtQuit, "quit must never resurrect the overlay");
console.log("Overlay lifecycle checks passed: native hit-test recovery, 10,000 entries, stale IPC, non-activating z-order recovery, blur, renderer restart, and explicit chat focus.");
