"use strict";

const { app, BrowserWindow, ipcMain, screen, Tray, Menu, nativeImage } = require("electron");
const fs = require("fs");
const path = require("path");
const { updateDragDirection } = require("./drag-direction");
const { PET_WINDOW_SIZE, constrainPetBounds, petBoundsFromNative } = require("./window-geometry");
const { createOverlayState } = require("./overlay-state");

// "floating" on Windows Electron 37 can put this native window behind the
// taskbar and demote it from the real TOPMOST group.
const PET_TOPMOST_LEVEL = "pop-up-menu";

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
let dragTimer;
let overlayTimer;
let recoveryTimer;
let petReady = false;
let mouseIgnored = null;
const overlayState = createOverlayState();
let activeDrag = null;
const appIconPath = path.join(__dirname, "../assets/app-icon.ico");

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

function send(window, channel, data) {
  if (window && !window.isDestroyed() && !window.webContents.isDestroyed()) window.webContents.send(channel, data);
}

function getPetBounds() {
  return petWindow && !petWindow.isDestroyed() ? petBoundsFromNative(petWindow.getBounds()) : null;
}
function setPetMouseIgnored(enabled) {
  if (!petWindow || petWindow.isDestroyed()) return;
  // The native host owns this flag. An old renderer message must never make
  // an active drag click-through or disagree with a cached renderer boolean.
  const next = activeDrag ? false : Boolean(enabled);
  if (next === mouseIgnored) return;
  // The main process already samples the real cursor. Do not enable Electron
  // 37's legacy child-window mouse forwarding just to maintain hover state.
  petWindow.setIgnoreMouseEvents(next, { forward: false });
  mouseIgnored = next;
}
function updatePetInput(point = screen.getCursorScreenPoint()) {
  const bounds = getPetBounds();
  if (!bounds) return;
  setPetMouseIgnored(overlayState.shouldIgnore(point, bounds, { dragging: Boolean(activeDrag) }));
}
function restorePetLayer(reassert = false) {
  if (!petReady || !petWindow || petWindow.isDestroyed() || app.isQuitting) return;
  // moveTop changes z-order, not keyboard focus. Never use show()/focus() on
  // this overlay; explicit chat opening is the only activating operation.
  if (!activeDrag) {
    if (reassert) petWindow.setAlwaysOnTop(false);
    petWindow.setAlwaysOnTop(true, PET_TOPMOST_LEVEL);
  }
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
  mouseIgnored = null;
  setPetMouseIgnored(false);
  petWindow.loadFile(path.join(__dirname, "pet.html"));
  restorePetLayer(true);
}
function schedulePetRecovery(delay = 400) {
  if (app.isQuitting || recoveryTimer) return;
  recoveryTimer = setTimeout(recoverPetRenderer, delay);
}
function positionPet(x, y, area) {
  const bounds = getPetBounds();
  if (!bounds) return null;
  const next = constrainPetBounds(x, y, area || screen.getDisplayMatching(bounds).workArea);
  if (!next) return null;
  // Passing the explicit design size avoids cumulative DIP <-> native-pixel
  // rounding in setPosition() on fractional Windows display scales.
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
  // Polling a stationary cursor must not resize/reposition the native window.
  if (!dx && !dy) return;
  updateDragDirection(state, dx);
  if (Math.abs(cursor.x - state.start.x) + Math.abs(cursor.y - state.start.y) > 3) state.moved = true;
  // Keep the intended logical position for this drag instead of feeding native
  // floor-rounded x/y back into the next 1-DIP movement. Rebase to the clamped
  // position at an edge so reversing immediately moves away from that edge.
  const next = positionPet(state.position.x + dx, state.position.y + dy,
    screen.getDisplayNearestPoint(cursor).workArea);
  if (next) state.position = { x: next.x, y: next.y };
  if ((dx || dy) && activeDrag === state) send(petWindow, "pet:drag-motion", { requestId: state.requestId, direction: state.direction, moved: state.moved, dx, dy });
}
function endDrag(reason = "released", requestId) {
  if (requestId !== undefined && requestId !== activeDrag?.requestId) return;
  clearInterval(dragTimer);
  dragTimer = null;
  const previous = activeDrag;
  activeDrag = null;
  if (previous) send(petWindow, "pet:drag-released", { requestId: previous.requestId, moved: previous.moved, direction: previous.direction, reason });
  updatePetInput();
}

function createPetWindow() {
  const area = screen.getPrimaryDisplay().workArea;
  petWindow = new BrowserWindow({
    ...PET_WINDOW_SIZE, x: area.x + Math.max(0, area.width - 250), y: area.y + Math.max(0, area.height - 320),
    frame: false, transparent: true, resizable: false, alwaysOnTop: true, skipTaskbar: true, hasShadow: false,
    minimizable: false, maximizable: false, fullscreenable: false,
    // Mouse interaction belongs to the overlay; keyboard focus stays with the
    // user's foreground application. Native activation occurs before DOM
    // preventDefault(), so the BrowserWindow itself must be non-focusable.
    focusable: false, show: false,
    icon: appIconPath,
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false }
  });
  petWindow.setAlwaysOnTop(true, PET_TOPMOST_LEVEL);
  petWindow.once("ready-to-show", () => {
    if (petWindow && !petWindow.isDestroyed()) {
      petReady = true;
      restorePetLayer(true);
    }
  });
  // Repair initial non-client/DPI rounding once before the renderer is shown.
  positionPet(area.x + Math.max(0, area.width - 250), area.y + Math.max(0, area.height - 320), area);
  petWindow.loadFile(path.join(__dirname, "pet.html"));
  // This window intentionally never owns keyboard focus. Losing keyboard
  // focus is not proof that the physical mouse button has been released.
  petWindow.on("restore", () => restorePetLayer(true));
  petWindow.on("show", () => { if (petReady) updatePetInput(); });
  petWindow.on("unresponsive", () => schedulePetRecovery(5000));
  petWindow.on("responsive", () => { clearTimeout(recoveryTimer); recoveryTimer = null; restorePetLayer(); });
  petWindow.webContents.on("render-process-gone", () => schedulePetRecovery());
  petWindow.webContents.on("did-finish-load", () => {
    clearTimeout(recoveryTimer); recoveryTimer = null;
    overlayState.reset(); mouseIgnored = null; updatePetInput();
    if (petReady) restorePetLayer();
  });
  petWindow.on("closed", () => {
    petReady = false;
    clearTimeout(recoveryTimer); recoveryTimer = null;
    petWindow = null; endDrag(); mouseIgnored = null; overlayState.reset();
  });
}
function createChatWindow() {
  chatWindow = new BrowserWindow({
    width: 440,
    height: 660,
    show: false,
    resizable: true,
    minWidth: 370,
    minHeight: 520,
    backgroundColor: "#f6efe2",
    title: "千织 · 千织屋工作间",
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

function showChat() {
  if (!app.isReady()) { app.whenReady().then(showChat); return; }
  if (!chatWindow || chatWindow.isDestroyed()) createChatWindow();
  endDrag("chat-opened");
  chatWindow.show();
  chatWindow.focus();
}

function returnHome() {
  endDrag("return-home");
  const area = screen.getPrimaryDisplay().workArea;
  positionPet(area.x + area.width - 250, area.y + area.height - 320, area);
  restorePetLayer(true);
}

function createTray() {
  const icon = nativeImage.createFromPath(path.join(__dirname, "../assets/tray.png"));
  tray = new Tray(icon.isEmpty() ? nativeImage.createEmpty() : icon);
  tray.setToolTip("千织AI桌宠");
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "打开千织屋聊天", click: showChat },
    { label: "回到屏幕右下角", click: returnHome },
    { label: "恢复千织显示与操作", click: recoverPetRenderer },
    { type: "separator" },
    { label: "退出", click: () => { app.isQuitting = true; app.quit(); } }
  ]));
  tray.on("double-click", showChat);
}

function assistantTextFromResponse(data) {
  const content = data?.choices?.[0]?.message?.content;
  if (typeof content === "string") return content.trim();
  if (Array.isArray(content)) {
    return content
      .map((part) => typeof part === "string" ? part : part?.text || part?.content || "")
      .join("")
      .trim();
  }
  if (typeof content?.text === "string") return content.text.trim();
  return "";
}

async function deepSeekChat({ messages, purpose }) {
  const settings = readSettings();
  if (!settings.apiKey) {
    return { ok: false, code: "NO_API_KEY", message: "先在右上角设置里填写 DeepSeek API Key。" };
  }

  const system = [
    "你正在扮演《原神》角色千织的Q版桌宠。",
    "千织来自稻妻，在枫丹经营千织屋，是极有主见的服装设计师。",
    "她说话直接、冷静、自信，不奉承客人，也不浪费时间；关心别人时更常给出实际建议。",
    "她追求创作自由，擅长裁剪、设计与双剑，拥有岩元素力量，助手是小人偶“袖”。",
    "她喜欢不加奶不加糖的黑咖啡、精致清淡的稻妻点心、寻找灵感和工作后泡澡。",
    "保持千织自己的口吻，只说符合服装设计师、千织屋主人和岩元素剑士身份的话。",
    `称呼用户为${settings.userName || "旅行者"}。`,
    purpose === "monologue"
      ? "这是工作间里的自言自语，只输出一句不超过32个汉字的话，可以提设计、布料、客人、咖啡、袖或灵感。"
      : "这是千织屋聊天窗口，回答自然、有角色感，尽量不超过120字。"
  ].join("");

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), purpose === "monologue" ? 45000 : 90000);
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
        thinking: { type: "disabled" },
        stream: false,
        temperature: purpose === "monologue" ? 1.05 : 0.8,
        max_tokens: purpose === "monologue" ? 160 : 800
      })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data?.error?.message || `HTTP ${response.status}`);
    const message = assistantTextFromResponse(data);
    if (!message) return { ok: false, code: "EMPTY_RESPONSE", message: "模型没有返回正文。" };
    return { ok: true, message };
  } catch (error) {
    if (error.name === "AbortError") {
      return { ok: false, code: "TIMEOUT", message: "DeepSeek 响应超时。" };
    }
    return { ok: false, code: "API_ERROR", message: `DeepSeek 请求失败：${error.message}` };
  } finally {
    clearTimeout(timeout);
  }
}

const lock = isTestRun || app.requestSingleInstanceLock();
if (!lock) app.quit();
else app.whenReady().then(() => {
  app.setAppUserModelId("com.personal.chiori.ai.pet");
  createPetWindow();
  createChatWindow();
  createTray();
  let lastCursorMessage = 0;
  cursorTimer = setInterval(() => {
    if (!petWindow || petWindow.isDestroyed()) return;
    const point = screen.getCursorScreenPoint();
    updatePetInput(point);
    const now = Date.now();
    if (now - lastCursorMessage >= 180) {
      lastCursorMessage = now;
      send(petWindow, "cursor:update", { ...point, bounds: getPetBounds() });
    }
  }, 32);
  overlayTimer = setInterval(() => { if (!activeDrag) restorePetLayer(); }, 2500);
  screen.on("display-removed", returnHome);
  screen.on("display-metrics-changed", () => {
    const bounds = getPetBounds();
    if (bounds && !activeDrag) positionPet(bounds.x, bounds.y);
  });
  if (process.argv.includes("--smoke-test")) {
    setTimeout(() => { app.isQuitting = true; app.quit(); }, 5000);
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
        fs.writeFileSync(path.join(qaDir, "chat.png"), chatImage.toPNG());
        fs.writeFileSync(path.join(qaDir, "pet.png"), petImage.toPNG());
      } finally {
        app.isQuitting = true;
        app.quit();
      }
    }, 2200);
  }
});

app.on("second-instance", showChat);
app.on("window-all-closed", () => {});
app.on("before-quit", () => {
  app.isQuitting = true;
  clearInterval(cursorTimer);
  clearInterval(overlayTimer);
  clearTimeout(recoveryTimer);
  endDrag("app-quitting");
});

ipcMain.handle("settings:get", readSettings);
ipcMain.handle("settings:save", (_, settings) => {
  const saved = writeSettings(settings);
  send(petWindow, "settings:changed", saved);
  return saved;
});
ipcMain.handle("deepseek:chat", (_, payload) => deepSeekChat(payload));
ipcMain.handle("desktop:info", () => {
  const petBounds = getPetBounds();
  const display = petBounds ? screen.getDisplayMatching(petBounds) : screen.getPrimaryDisplay();
  return { workArea: display.workArea, petBounds };
});
ipcMain.on("pet:move", (_, { x, y } = {}) => { if (!activeDrag) positionPet(x, y); });
ipcMain.handle("pet:drag-start", (_, { requestId } = {}) => {
  if (!petWindow || petWindow.isDestroyed()) return null;
  if (typeof requestId !== "string" || !requestId || requestId.length > 160) return null;
  endDrag("restart");
  const cursor = screen.getCursorScreenPoint();
  const bounds = getPetBounds();
  const position = positionPet(bounds.x, bounds.y) || bounds;
  activeDrag = { requestId, start: cursor, last: cursor, position: { x: position.x, y: position.y }, direction: null, pendingDirection: null, pendingDistance: 0, moved: false };
  setPetMouseIgnored(false);
  dragTimer = setInterval(moveDrag, 16);
  return { requestId, cursor, petBounds: getPetBounds() };
});
ipcMain.on("pet:drag-move", (_, { requestId } = {}) => {
  if (typeof requestId === "string" && requestId === activeDrag?.requestId) moveDrag(requestId);
});
ipcMain.on("pet:drag-end", (_, { requestId } = {}) => {
  if (typeof requestId === "string" && requestId === activeDrag?.requestId) endDrag("released", requestId);
});
ipcMain.on("pet:hit-regions", (event, rectangles) => {
  if (!petWindow || event.sender !== petWindow.webContents) return;
  overlayState.updateRegions(rectangles);
  updatePetInput();
});
// Compatibility with an older/pre-reload renderer: do not trust a delayed
// boolean; recompute from the current native cursor and current drag instead.
ipcMain.on("pet:passthrough", () => updatePetInput());
ipcMain.on("chat:show", showChat);
ipcMain.on("chat:hide", () => chatWindow?.hide());
ipcMain.on("pet:message", (_, message) => send(petWindow, "pet:message", message));
ipcMain.on("app:quit", () => { app.isQuitting = true; app.quit(); });
