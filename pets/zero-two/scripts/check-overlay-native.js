"use strict";

// Real Electron/Windows host, positioned outside the desktop. No injected
// desktop input, user settings, AI/network calls or foreground activation.
// This validates native hide/topmost recovery, not physical mouse dragging.
const electron = require("electron");
const { app, BrowserWindow, session } = electron;
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { execFileSync } = require("node:child_process");
const root = path.resolve(__dirname, "..");
const qaDir = path.join(root, "qa");
fs.mkdirSync(qaDir, { recursive: true });
app.setPath("userData", path.join(qaDir, "overlay-native-profile"));
app.disableHardwareAcceleration();
app.commandLine.appendSwitch("disable-gpu");
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const windows = [];
const noop = () => {};

app.whenReady().then(async () => {
  try {
    session.defaultSession.webRequest.onBeforeRequest((details, callback) => callback({ cancel: /^https?:|^wss?:/i.test(details.url) }));
    const primary = electron.screen.getPrimaryDisplay().workArea;
    const area = { ...primary, x: primary.x + primary.width + 2048 };
    const cursor = { x: area.x, y: area.y };
    function WindowFactory(options) {
      const win = new BrowserWindow(options);
      windows.push(win);
      return win;
    }
    const appStub = {
      disableHardwareAcceleration: noop, commandLine: { appendSwitch: noop },
      setName: noop, setPath: noop, getPath: () => path.join(qaDir, "overlay-native-profile"),
      requestSingleInstanceLock: () => true, whenReady: () => ({ then: noop }),
      on: noop, isReady: () => true
    };
    const surface = {
      ...electron, app: appStub, BrowserWindow: WindowFactory,
      screen: {
        getPrimaryDisplay: () => ({ workArea: area }), getDisplayMatching: () => ({ workArea: area }),
        getDisplayNearestPoint: () => ({ workArea: area }), getCursorScreenPoint: () => ({ ...cursor })
      }
    };
    const context = {
      console, URL, Buffer, AbortController, setTimeout, clearTimeout, setInterval, clearInterval,
      process: { argv: [], cwd: () => root }, __dirname: path.join(root, "src"),
      require(name) {
        if (name === "electron") return surface;
        if (name === "fs") return { readFileSync() { throw new Error("Native overlay QA never reads user settings."); } };
        if (name.startsWith("./")) return require(path.join(root, "src", name));
        return require(name);
      }
    };
    vm.runInNewContext(fs.readFileSync(path.join(root, "src", "main.js"), "utf8") +
      "\nglobalThis.nativeQA={createPetWindow,restorePetLayer,updatePetInput};", context);
    context.nativeQA.createPetWindow();
    const win = windows[0];
    await Promise.race([
      new Promise(resolve => win.once("ready-to-show", resolve)),
      pause(12000).then(() => { throw new Error("Native overlay did not become ready."); })
    ]);
    assert(win.getBounds().x >= primary.x + primary.width, "probe must remain outside the visible desktop");
    assert.equal(win.isFocusable(), false);
    assert.equal(win.isFocused(), false);
    const samples = [];
    for (let cycle = 0; cycle < 12; cycle++) {
      win.setAlwaysOnTop(false);
      win.hide();
      assert.equal(win.isVisible(), false);
      context.nativeQA.restorePetLayer();
      await pause(75);
      const sample = { cycle, visible: win.isVisible(), topmost: win.isAlwaysOnTop(), focused: win.isFocused() };
      assert.equal(sample.visible, true);
      assert.equal(sample.topmost, true);
      assert.equal(sample.focused, false);
      samples.push(sample);
    }
    const bounds = win.getBounds();
    const nativeHandle = win.getNativeWindowHandle().readBigUInt64LE().toString();
    function readNativeState() {
      const text = execFileSync("pwsh.exe", ["-NoProfile", "-File", path.join(root, "scripts", "read-overlay-window-state.ps1"), "-TargetProcessId", String(process.pid)], { encoding: "utf8", windowsHide: true });
      const value = JSON.parse(text);
      const host = (Array.isArray(value) ? value : [value]).find(item => item.Handle === nativeHandle);
      assert(host, "the OS must report the real test host HWND");
      assert.equal(host.Topmost, true, "native WS_EX_TOPMOST must exist, not just Electron's reported state");
      assert.equal(host.NoActivate, true);
      return host;
    }
    cursor.x = bounds.x + 110; cursor.y = bounds.y + 180;
    context.nativeQA.updatePetInput();
    const acceptingMouse = readNativeState();
    assert.equal(acceptingMouse.Transparent, false);
    cursor.x = bounds.x - 20; cursor.y = bounds.y - 20;
    context.nativeQA.updatePetInput();
    const passingMouse = readNativeState();
    assert.equal(passingMouse.Transparent, true);
    assert.equal(win.isFocused(), false);
    fs.writeFileSync(path.join(qaDir, "overlay-native-check.json"), JSON.stringify({
      ok: true, samples, bounds, acceptingMouse, passingMouse, realNativeWindow: true, desktopInputInjected: false, userSettingsRead: false,
      limitation: "Native host hide/topmost restoration only. Physical mouse dragging and every third-party fullscreen app are not exercised."
    }, null, 2));
    console.log("PASS: 12 native recovery cycles plus real HWND TOPMOST/NOACTIVATE and click-through flags; no focus or desktop input.");
    for (const window of windows) if (!window.isDestroyed()) window.destroy();
    app.exit(0);
  } catch (error) {
    console.error(error);
    fs.writeFileSync(path.join(qaDir, "overlay-native-check.json"), JSON.stringify({ ok: false, error: String(error.stack || error) }, null, 2));
    for (const window of windows) if (!window.isDestroyed()) window.destroy();
    app.exit(1);
  }
});
