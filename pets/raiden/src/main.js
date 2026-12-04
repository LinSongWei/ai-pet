const { app, BrowserWindow, ipcMain, screen, Tray, Menu, nativeImage } = require("electron");
const fs = require("fs");
const path = require("path");
const { PET_WINDOW_SIZE, constrainPetBounds, petBoundsFromNative } = require("./window-geometry");
const { createOverlayState } = require("./overlay-state");

// Unlike "floating" on Electron 37/Windows, this level does not insert the
// native window behind the taskbar and potentially drop WS_EX_TOPMOST.
const PET_TOPMOST_LEVEL = "pop-up-menu";

// Transparent always-on-top windows can hit unstable GPU/WebGPU paths on
// some Windows 11 preview builds. Software rendering is plenty for this pet.
app.disableHardwareAcceleration();
app.commandLine.appendSwitch("disable-gpu");
app.commandLine.appendSwitch("disable-gpu-compositing");
app.commandLine.appendSwitch("disable-features", "Vulkan,UseDawn,WebGPU");

const isTestRun = process.argv.includes("--smoke-test") || process.argv.includes("--capture-test");
if (isTestRun) {
  const testProfile = path.join(process.cwd(), "qa", "test-profile");
  app.setPath("userData", testProfile);
  app.setPath("sessionData", path.join(testProfile, "session"));
}

let petWindow;
let chatWindow;
let tray;
let cursorTimer;
let overlayTimer;
let dragTimer;
let recoveryTimer;
let petReady = false;
let mouseIgnored = null;
let activeDrag = null;
const overlayState = createOverlayState();
const appIconPath = path.join(__dirname, "../assets/app-icon-v1.ico");

const defaults = {
  apiKey: "",
  baseUrl: "https://api.deepseek.com",
  model: "deepseek-v4-flash",
  userName: "旅行者",
  autoTalk: true,
  autoTalkMinutes: 5,
  launchAtLogin: false
};

function settingsPath() {
  return path.join(app.getPath("userData"), "settings.json");
}

function readSettings() {
  try {
    return { ...defaults, ...JSON.parse(fs.readFileSync(settingsPath(), "utf8")) };
  } catch {
    return { ...defaults };
  }
}

function writeSettings(next) {
  const safe = { ...defaults, ...next };
  fs.mkdirSync(path.dirname(settingsPath()), { recursive: true });
  fs.writeFileSync(settingsPath(), JSON.stringify(safe, null, 2), "utf8");
  app.setLoginItemSettings({ openAtLogin: Boolean(safe.launchAtLogin) });
  return safe;
}

function getPetBounds() {
  return petWindow && !petWindow.isDestroyed() ? petBoundsFromNative(petWindow.getBounds()) : null;
}

function sendToPet(channel, data) {
  if (petWindow && !petWindow.isDestroyed() && !petWindow.webContents.isDestroyed()) {
    petWindow.webContents.send(channel, data);
  }
}

function setPetMouseIgnored(enabled) {
  if (!petWindow || petWindow.isDestroyed()) return;
  const next = !activeDrag && Boolean(enabled);
  if (mouseIgnored === next) return;
  // Native cursor polling replaces Electron's legacy forwarded WM_MOUSEMOVE.
  petWindow.setIgnoreMouseEvents(next, { forward: false });
  mouseIgnored = next;
}

function updatePetInput(point) {
  const bounds = getPetBounds();
  if (bounds) setPetMouseIgnored(overlayState.shouldIgnore(point ?? screen.getCursorScreenPoint(), bounds, { dragging: Boolean(activeDrag) }));
}

function restorePetLayer(reassert = false) {
  if (!petReady || !petWindow || petWindow.isDestroyed() || app.isQuitting) return;
  if (reassert) {
    // Rebuild the native group even if Electron's own level cache is stale.
    petWindow.setAlwaysOnTop(false);
    mouseIgnored = null;
  }
  petWindow.setAlwaysOnTop(true, PET_TOPMOST_LEVEL);
  if (!petWindow.isVisible()) petWindow.showInactive();
  if (!activeDrag) petWindow.moveTop();
  updatePetInput();
}

function recoverPetRenderer() {
  clearTimeout(recoveryTimer);
  recoveryTimer = null;
  if (!petWindow || petWindow.isDestroyed() || app.isQuitting) return;
  endDrag("renderer-recovery");
  overlayState.reset();
  petWindow.loadFile(path.join(__dirname, "pet.html"));
  restorePetLayer(true);
}

function schedulePetRecovery(delay = 400) {
  if (!app.isQuitting && !recoveryTimer) recoveryTimer = setTimeout(recoverPetRenderer, delay);
}

function positionPet(x, y, area) {
  const bounds = getPetBounds();
  if (!bounds) return null;
  const next = constrainPetBounds(x, y, area || screen.getDisplayMatching(bounds).workArea);
  if (!next) return null;
  petWindow.setBounds(next, false);
  return next;
}

function moveDrag(requestId) {
  if (!activeDrag || !petWindow || petWindow.isDestroyed()) return;
  if (requestId !== undefined && requestId !== activeDrag.requestId) return;
  const state = activeDrag;
  const cursor = screen.getCursorScreenPoint();
  const dx = cursor.x - state.last.x;
  const dy = cursor.y - state.last.y;
  state.last = cursor;
  if (!dx && !dy) return;

  if (Math.abs(dx) >= 1) {
    const sameDirection = state.directionAccumulator === 0 || Math.sign(dx) === Math.sign(state.directionAccumulator);
    state.directionAccumulator = sameDirection ? state.directionAccumulator + dx : dx;
    // Keep Raiden's responsive 3-DIP reversal threshold and original sprites.
    if (Math.abs(state.directionAccumulator) >= 3) {
      state.direction = state.directionAccumulator > 0 ? "right" : "left";
      state.directionAccumulator = Math.sign(state.directionAccumulator);
    }
  }
  if (Math.abs(cursor.x - state.start.x) + Math.abs(cursor.y - state.start.y) > 3) state.moved = true;
  // Keep the desired logical position independent of floor-rounded native
  // coordinates; rebase immediately when a screen edge clamps movement.
  const next = positionPet(state.position.x + dx, state.position.y + dy,
    screen.getDisplayNearestPoint(cursor).workArea);
  if (next) state.position = { x: next.x, y: next.y };
  sendToPet("pet:drag-motion", { requestId: state.requestId, direction: state.direction, moved: state.moved, dx, dy });
}

function endDrag(reason = "released", requestId) {
  if (requestId !== undefined && requestId !== activeDrag?.requestId) return;
  clearInterval(dragTimer);
  dragTimer = null;
  const previous = activeDrag;
  activeDrag = null;
  if (previous) sendToPet("pet:drag-released", { requestId: previous.requestId, moved: previous.moved, reason });
  updatePetInput();
}

function returnHome() {
  endDrag("return-home");
  const area = screen.getPrimaryDisplay().workArea;
  positionPet(area.x + area.width - 250, area.y + area.height - 320, area);
  restorePetLayer();
}

function createPetWindow() {
  const area = screen.getPrimaryDisplay().workArea;
  const start = constrainPetBounds(area.x + area.width - 250, area.y + area.height - 320, area);
  petWindow = new BrowserWindow({
    ...PET_WINDOW_SIZE,
    ...start,
    frame: false,
    transparent: true,
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    focusable: false,
    show: false,
    icon: appIconPath,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  });
  petWindow.setAlwaysOnTop(true, PET_TOPMOST_LEVEL);
  petWindow.once("ready-to-show", () => {
    petReady = true;
    restorePetLayer(true);
  });
  petWindow.on("restore", () => restorePetLayer(true));
  petWindow.on("show", () => { if (petReady) updatePetInput(); });
  petWindow.on("unresponsive", () => schedulePetRecovery(5000));
  petWindow.on("responsive", () => {
    clearTimeout(recoveryTimer);
    recoveryTimer = null;
    restorePetLayer();
  });
  petWindow.webContents.on("render-process-gone", () => schedulePetRecovery());
  petWindow.webContents.on("did-finish-load", () => {
    clearTimeout(recoveryTimer);
    recoveryTimer = null;
    endDrag("renderer-reloaded");
    overlayState.reset();
    mouseIgnored = null;
    updatePetInput();
    if (petReady) restorePetLayer();
  });
  if (start) positionPet(start.x, start.y, area);
  petWindow.loadFile(path.join(__dirname, "pet.html"));
  petWindow.on("closed", () => {
    petReady = false;
    petWindow = null;
    mouseIgnored = null;
    clearTimeout(recoveryTimer);
    recoveryTimer = null;
    endDrag("closed");
    overlayState.reset();
  });
}

function createChatWindow() {
  chatWindow = new BrowserWindow({
    width: 430,
    height: 640,
    show: false,
    resizable: true,
    minWidth: 360,
    minHeight: 500,
    backgroundColor: "#f8f3fb",
    title: "雷电将军 · 天守小憩",
    autoHideMenuBar: true,
    icon: appIconPath,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  chatWindow.loadFile(path.join(__dirname, "chat.html"));
  chatWindow.on("close", (event) => {
    if (!app.isQuitting) {
      event.preventDefault();
      chatWindow.hide();
    }
  });
  chatWindow.on("closed", () => { chatWindow = null; });
}

function createTray() {
  const icon = nativeImage.createFromPath(path.join(__dirname, "../assets/tray-v2.png"));
  tray = new Tray(icon.isEmpty() ? nativeImage.createEmpty() : icon);
  tray.setToolTip("雷电将军AI桌宠");
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "打开聊天", click: () => showChat() },
    { label: "让她回到屏幕右下角", click: returnHome },
    { label: "恢复雷电将军的显示与操作", click: recoverPetRenderer },
    { type: "separator" },
    { label: "退出", click: () => { app.isQuitting = true; app.quit(); } }
  ]));
  tray.on("double-click", showChat);
}

function showChat() {
  if (!chatWindow || chatWindow.isDestroyed()) createChatWindow();
  endDrag("chat-opened");
  chatWindow.show();
  chatWindow.focus();
}

function assistantTextFromResponse(data) {
  const content = data?.choices?.[0]?.message?.content;
  if (typeof content === "string") return content.trim();
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") return part;
        if (typeof part?.text === "string") return part.text;
        if (typeof part?.content === "string") return part.content;
        return "";
      })
      .join("")
      .trim();
  }
  if (typeof content?.text === "string") return content.text.trim();
  return "";
}

async function deepSeekChat({ messages, purpose }) {
  const settings = readSettings();
  if (!settings.apiKey) {
    return { ok: false, code: "NO_API_KEY", message: "请先在右上角设置中填写 DeepSeek API Key。" };
  }
  const system = `你正在扮演Q版雷电将军桌宠。性格威严但可爱，偶尔嘴硬，喜欢甜食三彩团子和轻小说，会关心正在电脑前工作的主人。称呼用户为${settings.userName || "旅行者"}。回答自然、简短、有角色感，不要声称自己是真人。${purpose === "monologue" ? "这是桌宠自言自语，只输出一句不超过32个汉字的话，不提API或模型。" : "这是桌宠聊天窗口，每次回复尽量不超过120字。"}`;
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    purpose === "monologue" ? 45000 : 90000
  );
  try {
    const response = await fetch(`${settings.baseUrl.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${settings.apiKey}`
      },
      body: JSON.stringify({
        model: settings.model,
        messages: [{ role: "system", content: system }, ...messages.slice(-16)],
        // DeepSeek V4 turns thinking on by default. Short role-play lines do
        // not need it, and the previous 80-token budget could be consumed by
        // reasoning before any visible answer was produced.
        thinking: { type: "disabled" },
        stream: false,
        temperature: purpose === "monologue" ? 1.05 : 0.8,
        max_tokens: purpose === "monologue" ? 160 : 800
      })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data?.error?.message || `HTTP ${response.status}`);
    const message = assistantTextFromResponse(data);
    if (!message) {
      const finishReason = data?.choices?.[0]?.finish_reason || "unknown";
      return {
        ok: false,
        code: "EMPTY_RESPONSE",
        message: `模型没有返回正文（finish_reason: ${finishReason}）`
      };
    }
    return { ok: true, message };
  } catch (error) {
    if (error.name === "AbortError") {
      return {
        ok: false,
        code: "TIMEOUT",
        message: "DeepSeek 响应超时，请检查网络或稍后再试。"
      };
    }
    return { ok: false, code: "API_ERROR", message: `DeepSeek 请求失败：${error.message}` };
  } finally {
    clearTimeout(timeout);
  }
}

app.whenReady().then(() => {
  app.setAppUserModelId("com.personal.raiden.ai.pet");
  createPetWindow();
  createChatWindow();
  createTray();
  let lastCursorMessage = 0;
  cursorTimer = setInterval(() => {
    const bounds = getPetBounds();
    if (!bounds) return;
    const point = screen.getCursorScreenPoint();
    updatePetInput(point);
    const now = Date.now();
    if (now - lastCursorMessage >= 180) {
      lastCursorMessage = now;
      sendToPet("cursor:update", { ...point, bounds });
    }
  }, 32);
  overlayTimer = setInterval(() => { if (!activeDrag) restorePetLayer(); }, 2500);
  screen.on("display-removed", returnHome);
  screen.on("display-metrics-changed", () => {
    const bounds = getPetBounds();
    if (bounds && !activeDrag) positionPet(bounds.x, bounds.y);
  });
  if (process.argv.includes("--smoke-test")) {
    setTimeout(() => {
      app.isQuitting = true;
      app.quit();
    }, 5000);
  }
  if (process.argv.includes("--capture-test")) {
    const qaDir = path.join(process.cwd(), "qa");
    fs.mkdirSync(qaDir, { recursive: true });
    chatWindow.show();
    setTimeout(async () => {
      try {
        const [chatImage, petImage] = await Promise.all([
          chatWindow.capturePage(),
          petWindow.capturePage()
        ]);
        fs.writeFileSync(path.join(qaDir, "chat-v2.png"), chatImage.toPNG());
        fs.writeFileSync(path.join(qaDir, "pet-v2.png"), petImage.toPNG());
      } finally {
        app.isQuitting = true;
        app.quit();
      }
    }, 2200);
  }
});

app.on("window-all-closed", () => {});
app.on("before-quit", () => {
  app.isQuitting = true;
  clearInterval(cursorTimer);
  clearInterval(overlayTimer);
  clearTimeout(recoveryTimer);
  endDrag("quitting");
});

ipcMain.handle("settings:get", () => readSettings());
ipcMain.handle("settings:save", (_, settings) => {
  const saved = writeSettings(settings);
  petWindow?.webContents.send("settings:changed", saved);
  return saved;
});
ipcMain.handle("deepseek:chat", (_, payload) => deepSeekChat(payload));
ipcMain.handle("desktop:info", () => {
  const petBounds = getPetBounds();
  const display = petBounds
    ? screen.getDisplayMatching(petBounds)
    : screen.getPrimaryDisplay();
  return { workArea: display.workArea, petBounds };
});
const fromPet = event => petWindow && !petWindow.isDestroyed() && event.sender === petWindow.webContents;
ipcMain.on("pet:move", (event, { x, y } = {}) => {
  if (fromPet(event) && !activeDrag) positionPet(x, y);
});
ipcMain.handle("pet:drag-start", (event, { requestId } = {}) => {
  if (!fromPet(event) || typeof requestId !== "string" || !requestId || requestId.length > 160) return null;
  endDrag("restart");
  const cursor = screen.getCursorScreenPoint();
  const bounds = getPetBounds();
  const position = positionPet(bounds.x, bounds.y) || bounds;
  activeDrag = {
    requestId,
    start: cursor,
    last: cursor,
    position: { x: position.x, y: position.y },
    directionAccumulator: 0,
    direction: null,
    moved: false
  };
  setPetMouseIgnored(false);
  dragTimer = setInterval(moveDrag, 16);
  return { requestId, cursor, petBounds: getPetBounds() };
});
ipcMain.on("pet:drag-move", (event, { requestId } = {}) => {
  if (fromPet(event) && typeof requestId === "string") moveDrag(requestId);
});
ipcMain.on("pet:drag-end", (event, { requestId } = {}) => {
  if (fromPet(event) && typeof requestId === "string") endDrag("released", requestId);
});
ipcMain.on("pet:hit-regions", (event, rectangles) => {
  if (!fromPet(event)) return;
  overlayState.updateRegions(rectangles);
  updatePetInput();
});
ipcMain.on("chat:show", showChat);
ipcMain.on("chat:hide", () => chatWindow?.hide());
ipcMain.on("pet:message", (_, message) => petWindow?.webContents.send("pet:message", message));
ipcMain.on("app:quit", () => { app.isQuitting = true; app.quit(); });
