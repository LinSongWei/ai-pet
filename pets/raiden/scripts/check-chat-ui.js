"use strict";

// Run with Electron, not Node. The same file is the fixture's sandboxed
// preload; never load main.js, the real settings, or the real model API.
if (process.type === "renderer") {
  const { contextBridge } = require("electron");
  let settings = {
    apiKey: "preview-not-a-real-credential",
    baseUrl: "https://api.deepseek.com",
    model: "deepseek-v4-flash",
    userName: "旅行者",
    autoTalk: true,
    autoTalkMinutes: 5,
    launchAtLogin: false
  };
  contextBridge.exposeInMainWorld("raidenAPI", {
    getSettings: async () => ({ ...settings }),
    saveSettings: async update => ({ ...(settings = { ...settings, ...update }) }),
    sendToPet: () => {},
    chat: async () => ({
      ok: true,
      message: "庭中的雷樱，今日开得正好。\n\n坐一会儿吧，我替你留了一串三彩团子。"
    })
  });
} else {
  const { app, BrowserWindow, session } = require("electron");
  const assert = require("node:assert/strict");
  const fs = require("node:fs");
  const os = require("node:os");
  const path = require("node:path");
  const project = path.resolve(__dirname, "..");
  const root = process.argv[2] ? path.resolve(process.argv[2]) : project;
  const output = path.join(project, "qa", root === project ? "chat-ui" : "chat-ui-packaged");
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "raiden-chat-qa-"));
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  const snapshots = [];
  let window;
  let networkAttempts = 0;

  app.setPath("userData", profile);
  app.setPath("sessionData", path.join(profile, "session"));
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch("force-device-scale-factor", "1");
  // The fixture intentionally destroys all of its windows between sizes.
  app.on("window-all-closed", () => {});

  const evaluate = expression => window.webContents.executeJavaScript(expression);
  async function waitFor(expression, label) {
    const deadline = Date.now() + 5000;
    do {
      if (await evaluate(`Boolean(${expression})`)) return;
      await pause(40);
    } while (Date.now() < deadline);
    throw new Error(`Timed out: ${label}`);
  }

  async function picture(name) {
    await evaluate("document.fonts.ready.then(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true)))))");
    const image = await window.webContents.capturePage(undefined, { stayHidden: true });
    const { width, height } = image.getSize();
    assert(!image.isEmpty() && width > 0 && height > 0, "Offscreen screenshot must not be empty");
    fs.writeFileSync(path.join(output, `${name}.png`), image.toPNG());
    snapshots.push({ name, width, height });
  }

  async function chatLayout(label) {
    const result = await evaluate(`(() => {
      const root = document.documentElement;
      const rect = id => document.getElementById(id).getBoundingClientRect();
      const inView = box => box.width > 0 && box.height > 0 && box.x >= -1 && box.y >= -1 &&
        box.right <= root.clientWidth + 1 && box.bottom <= root.clientHeight + 1;
      return {
        width: root.clientWidth, height: root.clientHeight,
        documentWidth: Math.max(root.scrollWidth, document.body.scrollWidth),
        messagesHeight: rect('messages').height,
        settingsHidden: !document.getElementById('settings').open && rect('settings').width === 0,
        clippedMessages: [...document.querySelectorAll('.message-text')]
          .filter(el => el.scrollWidth > el.clientWidth + 1).length,
        quickActionsVisible: [...document.querySelectorAll('.quick-actions button')].filter(el => inView(el.getBoundingClientRect())).length,
        composerVisible: inView(rect('composer')),
        settingsTriggerVisible: inView(rect('settingsBtn')),
        sendVisible: inView(rect('sendBtn'))
      };
    })()`);
    assert(result.documentWidth <= result.width + 1, `${label}: chat must not scroll horizontally`);
    assert(result.messagesHeight >= 78, `${label}: conversation still needs usable height`);
    assert(result.settingsHidden, `${label}: closed modal must not overlap chat`);
    assert.equal(result.clippedMessages, 0, `${label}: message contents should wrap within their bubbles`);
    assert.equal(result.quickActionsVisible, 4, `${label}: all four quick actions must be visible`);
    assert(result.composerVisible && result.settingsTriggerVisible && result.sendVisible,
      `${label}: composer, send and settings controls must remain in view (${JSON.stringify(result)})`);
    return result;
  }

  async function openSettings() {
    await evaluate(`(() => {
      const trigger = document.getElementById('settingsBtn');
      trigger.focus();
      trigger.click();
    })()`);
    await waitFor("document.getElementById('settings').matches(':modal') && document.getElementById('model').value === 'deepseek-v4-flash'", "modal with mock settings");
    await evaluate("Promise.allSettled(document.getElementById('settings').getAnimations().map(animation => animation.finished)).then(() => true)");
  }

  async function settingsLayout(label) {
    const result = await evaluate(`(() => {
      const el = id => document.getElementById(id);
      const dialog = el('settings');
      const save = el('saveSettings');
      const saveRect = save.getBoundingClientRect();
      const visibleSave = save.contains(document.elementFromPoint(saveRect.x + saveRect.width / 2, saveRect.y + saveRect.height / 2));
      const widthCheck = id => {
        const input = el(id);
        const css = getComputedStyle(input);
        const context = document.createElement('canvas').getContext('2d');
        context.font = [css.fontWeight, css.fontSize, css.fontFamily].join(' ');
        const available = input.clientWidth - (parseFloat(css.paddingLeft) || 0) - (parseFloat(css.paddingRight) || 0);
        const text = context.measureText(input.value).width + (parseFloat(css.letterSpacing) || 0) * input.value.length;
        return { available, text, fits: available + 1 >= text };
      };
      let scroll = el('launchAtLogin').parentElement;
      while (scroll !== dialog && !/^(auto|scroll)$/.test(getComputedStyle(scroll).overflowY)) scroll = scroll.parentElement;
      const scrollable = scroll.scrollHeight > scroll.clientHeight + 1;
      if (scrollable) scroll.scrollTo({ top: scroll.scrollHeight, behavior: 'instant' });
      const tail = el('launchAtLogin').getBoundingClientRect();
      const region = scroll.getBoundingClientRect();
      const scrollEndReachesToggle = tail.top >= region.top - 1 && tail.bottom <= region.bottom + 1;
      const saveStillVisible = save.contains(document.elementFromPoint(saveRect.x + saveRect.width / 2, saveRect.y + saveRect.height / 2));
      if (scrollable) scroll.scrollTo({ top: 0, behavior: 'instant' });
      return {
        masked: el('apiKey').type === 'password', visibleSave, saveStillVisible,
        saveEnabled: !save.disabled,
        saveRect: saveRect.toJSON(), dialogRect: dialog.getBoundingClientRect().toJSON(),
        dialogHasHorizontalOverflow: dialog.scrollWidth > dialog.clientWidth + 1,
        api: widthCheck('baseUrl'), model: widthCheck('model'), scrollable, scrollEndReachesToggle
      };
    })()`);
    assert(result.masked, `${label}: Key must remain masked by default`);
    assert(result.visibleSave && result.saveStillVisible && result.saveEnabled, `${label}: save must be clickable before and after scrolling (${JSON.stringify(result)})`);
    assert(!result.dialogHasHorizontalOverflow, `${label}: settings must not scroll horizontally`);
    assert(result.api.fits && result.model.fits, `${label}: default URL and model must not be clipped (${JSON.stringify(result.api)}, ${JSON.stringify(result.model)})`);
    assert(result.scrollEndReachesToggle, `${label}: last settings toggle must be reachable`);
    return result;
  }

  async function pressEscape() {
    const debuggerTarget = window.webContents.debugger;
    debuggerTarget.attach("1.3");
    try {
      const key = { key: "Escape", code: "Escape", windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 };
      await debuggerTarget.sendCommand("Input.dispatchKeyEvent", { type: "rawKeyDown", ...key });
      await debuggerTarget.sendCommand("Input.dispatchKeyEvent", { type: "keyUp", ...key });
      await waitFor("!document.getElementById('settings').open && document.activeElement.id === 'settingsBtn'", "Escape closes and returns focus to settings trigger");
    } finally {
      debuggerTarget.detach();
    }
  }

  async function scrollSettingsToEnd() {
    await evaluate(`(() => {
      const dialog = document.getElementById('settings');
      let scroll = document.getElementById('launchAtLogin').parentElement;
      while (scroll !== dialog && !/^(auto|scroll)$/.test(getComputedStyle(scroll).overflowY)) scroll = scroll.parentElement;
      scroll.scrollTo({ top: scroll.scrollHeight, behavior: 'instant' });
    })()`);
  }

  async function withWindow(width, height, zoom, work) {
    window = new BrowserWindow({
      width, height, useContentSize: true, show: false, focusable: false, skipTaskbar: true, autoHideMenuBar: true,
      webPreferences: {
        session: session.fromPartition("raiden-chat-ui-qa"), offscreen: true,
        backgroundThrottling: false, nodeIntegration: false, contextIsolation: true,
        sandbox: true, preload: __filename
      }
    });
    try {
      await window.loadFile(path.join(root, "src", "chat.html"));
      window.webContents.setZoomFactor(zoom);
      await evaluate("document.fonts.ready.then(() => true)");
      return await work();
    } finally {
      if (!window.isDestroyed()) window.destroy();
      window = null;
    }
  }

  app.whenReady().then(async () => {
    try {
      fs.mkdirSync(output, { recursive: true });
      session.fromPartition("raiden-chat-ui-qa").webRequest.onBeforeRequest((details, callback) => {
        const blocked = /^(?:https?|wss?):/i.test(details.url);
        if (blocked) networkAttempts += 1;
        callback({ cancel: blocked });
      });
      const results = {};
      results.default = await withWindow(430, 640, 1, async () => {
        const layout = await chatLayout("430×640");
        await picture("chat");
        await evaluate(`(() => {
          const input = document.getElementById('input');
          input.value = '将军，今天庭院的雷樱开得好吗？';
          input.dispatchEvent(new Event('input', { bubbles: true }));
          document.getElementById('composer').requestSubmit();
        })()`);
        await waitFor("document.getElementById('messages').textContent.includes('我替你留了一串三彩团子')", "mock reply in chat");
        await picture("chat-conversation");
        await evaluate(`(() => {
          const input = document.getElementById('input');
          input.value = 'https://example.invalid/' + 'longword'.repeat(24);
          input.dispatchEvent(new Event('input', { bubbles: true }));
          document.getElementById('composer').requestSubmit();
        })()`);
        await waitFor("document.querySelectorAll('.message.user').length === 2 && !document.querySelector('.typing')", "second mock reply in chat");
        await chatLayout("430×640 with long text");
        await openSettings();
        await picture("settings");
        const settings = await settingsLayout("430×640");
        if (settings.scrollable) {
          await scrollSettingsToEnd();
          await picture("settings-more");
        }
        await pressEscape();
        return { layout, settings, escapeRestoresFocus: true };
      });
      results.narrow = await withWindow(350, 560, 1, async () => {
        const layout = await chatLayout("350×560");
        await picture("chat-narrow");
        await openSettings();
        const settings = await settingsLayout("350×560");
        await picture("settings-narrow");
        return { layout, settings };
      });
      results.zoomed = await withWindow(430, 640, 1.25, async () => {
        const layout = await chatLayout("430×640 at 125% zoom");
        await openSettings();
        return { layout, settings: await settingsLayout("430×640 at 125% zoom") };
      });
      // Offscreen viewports have no title bar. Also reserve conservative
      // non-client bounds to approximate the actual framed Windows client.
      results.framedClient = await withWindow(418, 602, 1, async () => {
        const layout = await chatLayout("418×602 framed-window client");
        await openSettings();
        const settings = await settingsLayout("418×602 framed-window client");
        await picture("settings-framed");
        return { layout, settings };
      });
      results.minimumClient = await withWindow(344, 460, 1, async () => {
        const layout = await chatLayout("344×460 minimum client");
        await openSettings();
        return { layout, settings: await settingsLayout("344×460 minimum client") };
      });
      assert.equal(networkAttempts, 0, "Chat UI should never attempt a direct remote resource fetch");
      fs.writeFileSync(path.join(output, "checks.json"), JSON.stringify({ ok: true, results, snapshots, networkAttempts, actualSettingsRead: false }, null, 2));
      console.log(`PASS: isolated layout, keyboard modal, scrolling, no clipping and no network at default, narrow and zoomed sizes. ${snapshots.length} PNGs in ${output}`);
      app.exit(0);
    } catch (error) {
      fs.writeFileSync(path.join(output, "checks.json"), JSON.stringify({ ok: false, error: String(error.stack || error), snapshots, networkAttempts }, null, 2));
      console.error(error);
      app.exit(1);
    }
  });
}
