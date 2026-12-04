"use strict";

// Launch only a real off-desktop pet window. Does not automate the physical
// pointer, activate an app, call a model, or read anyone's profile. Accepts
// a built app.asar as an optional first argument to test packaged code too.
const electron = require("electron");
const { app, BrowserWindow, session } = electron;
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { execFileSync } = require("node:child_process");
const root = process.argv[2] ? path.resolve(process.argv[2]) : path.resolve(__dirname, "..");
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "raiden-overlay-qa-"));
app.setPath("userData", profile);
app.setPath("sessionData", path.join(profile, "session"));
app.disableHardwareAcceleration();
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const noop = () => {};
let win;

app.whenReady().then(async () => {
  try {
    session.defaultSession.webRequest.onBeforeRequest((details, callback) =>
      callback({ cancel: /^(?:https?|wss?):/i.test(details.url) }));
    const rightEdge = Math.max(...electron.screen.getAllDisplays().map(({ bounds }) => bounds.x + bounds.width));
    const primary = electron.screen.getPrimaryDisplay().workArea;
    const area = { ...primary, x: rightEdge + 2048 };
    const cursor = { x: area.x, y: area.y };
    const appStub = { disableHardwareAcceleration: noop, commandLine: { appendSwitch: noop }, whenReady: () => ({ then: noop }), on: noop };
    function WindowFactory(options) { win = new BrowserWindow(options); return win; }
    const surface = {
      ...electron, app: appStub, BrowserWindow: WindowFactory,
      screen: {
        getPrimaryDisplay: () => ({ workArea: area }), getDisplayMatching: () => ({ workArea: area }),
        getDisplayNearestPoint: () => ({ workArea: area }), getCursorScreenPoint: () => ({ ...cursor })
      }
    };
    const context = {
      console, setTimeout, clearTimeout, setInterval, clearInterval,
      process: { argv: [], cwd: () => profile }, __dirname: path.join(root, "src"),
      require(name) {
        if (name === "electron") return surface;
        if (name === "fs") return { readFileSync() { throw new Error("QA never reads user settings."); } };
        return name.startsWith(".") ? require(path.join(root, "src", name)) : require(name);
      }
    };
    vm.runInNewContext(fs.readFileSync(path.join(root, "src", "main.js"), "utf8") +
      "\nglobalThis.qa={createPetWindow,restorePetLayer,updatePetInput};", context);

    context.qa.createPetWindow();
    await Promise.race([
      new Promise(resolve => win.once("ready-to-show", resolve)),
      pause(12000).then(() => { throw new Error("The test overlay did not become ready."); })
    ]);
    assert(win.getBounds().x > rightEdge, "QA must stay beyond every connected display");
    assert.equal(win.isFocusable(), false);
    assert.equal(win.isFocused(), false);
    for (let cycle = 0; cycle < 12; cycle++) {
      win.setAlwaysOnTop(false);
      win.hide();
      context.qa.restorePetLayer();
      await pause(75);
      assert.equal(win.isVisible(), true);
      assert.equal(win.isAlwaysOnTop(), true);
      assert.equal(win.isFocused(), false);
    }
    const bounds = win.getBounds();
    function readStyle() {
      const handle = win.getNativeWindowHandle().readBigUInt64LE().toString();
      const value = JSON.parse(execFileSync("powershell.exe", [
        "-NoProfile", "-NonInteractive", "-File", path.join(__dirname, "read-overlay-style.ps1"),
        "-WindowHandle", handle, "-ExpectedProcessId", String(process.pid)
      ], { encoding: "utf8", windowsHide: true }));
      assert.equal(value.topmost, true, "Check the Windows native flag, not just JS state");
      assert.equal(value.noActivate, true);
      return value;
    }
    cursor.x = bounds.x + 110; cursor.y = bounds.y + 175;
    context.qa.updatePetInput();
    assert.equal(readStyle().transparent, false);
    cursor.x = bounds.x - 20; cursor.y = bounds.y - 20;
    context.qa.updatePetInput();
    assert.equal(readStyle().transparent, true);
    console.log("PASS: real Windows overlay recovers 12 times, retains TOPMOST/NOACTIVATE, and toggles actual TRANSPARENT style.");
    win.destroy();
    app.exit(0);
  } catch (error) {
    console.error(error);
    if (win && !win.isDestroyed()) win.destroy();
    app.exit(1);
  }
});
