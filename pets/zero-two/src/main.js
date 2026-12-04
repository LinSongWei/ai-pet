const { app, BrowserWindow, ipcMain, screen, Tray, Menu, nativeImage } = require("electron");
const fs = require("fs");
const path = require("path");
const { updateDragDirection } = require("./drag-direction");
const { PET_WINDOW_SIZE, constrainPetBounds, petBoundsFromNative } = require("./window-geometry");
const { createOverlayState } = require("./overlay-state");
// Electron 37's "floating" inserts the window behind the Windows taskbar,
// which may drop it out of the native TOPMOST group.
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
let overlayTimer;
let dragTimer;
let recoveryTimer;
let petReady = false;
let mouseIgnored = null;
let activeDrag = null;
const overlayState = createOverlayState();
const appIconPath = path.join(__dirname, "../assets/app-icon.ico");

const defaults = {
  configVersion: 2,
  apiKey: "",
  baseUrl: "https://api.deepseek.com",
  model: "deepseek-v4-flash",
  userName: "Darling",
  autoTalk: true,
  autoTalkMinutes: 5,
  launchAtLogin: false
};

function settingsPath() {
  return path.join(app.getPath("userData"), "settings.json");
}

function readSettings() {
  try {
    const stored = JSON.parse(fs.readFileSync(settingsPath(), "utf8"));
    const settings = { ...defaults, ...stored };
    // Version 1.0.1 shipped deepseek-chat as its untouched default. Migrate
    // that old default once, while preserving every other user-entered model.
    if (!stored.configVersion && stored.model === "deepseek-chat") {
      settings.model = defaults.model;
    }
    return settings;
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

function sendPet(channel, data) {
  if (petWindow && !petWindow.isDestroyed() && !petWindow.webContents.isDestroyed()) {
    petWindow.webContents.send(channel, data);
  }
}

function setPetMouseIgnored(enabled) {
  if (!petWindow || petWindow.isDestroyed()) return;
  const next = !activeDrag && Boolean(enabled);
  if (next === mouseIgnored) return;
  // Native cursor polling makes Electron's legacy mouse forwarding unnecessary.
  petWindow.setIgnoreMouseEvents(next, { forward: false });
  mouseIgnored = next;
}

function updatePetInput(point = screen.getCursorScreenPoint()) {
  const bounds = getPetBounds();
  if (bounds) setPetMouseIgnored(overlayState.shouldIgnore(point, bounds, { dragging: Boolean(activeDrag) }));
}

function restorePetLayer(reassert = false) {
  if (!petReady || !petWindow || petWindow.isDestroyed() || app.isQuitting) return;
  if (reassert) petWindow.setAlwaysOnTop(false);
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
  mouseIgnored = null;
  setPetMouseIgnored(false);
  petWindow.loadFile(path.join(__dirname, "pet.html")).catch(() => schedulePetRecovery(5000));
  restorePetLayer(true);
}

function schedulePetRecovery(delay = 400) {
  if (app.isQuitting || recoveryTimer) return;
  recoveryTimer = setTimeout(recoverPetRenderer, delay);
}

function positionPet(x, y, workArea) {
  const bounds = getPetBounds();
  if (!bounds) return null;
  const next = constrainPetBounds(x, y, workArea || screen.getDisplayMatching(bounds).workArea);
  if (!next) return null;
  // Never feed the current native width/height into a move. The Windows
  // pixel-to-DIP round-trip can expand those values at fractional scaling.
  petWindow.setBounds(next, false);
  return next;
}

function moveDrag(requestId) {
  if (!activeDrag || (requestId !== undefined && requestId !== activeDrag.requestId)) return;
  const state = activeDrag;
  const cursor = screen.getCursorScreenPoint();
  const dx = cursor.x - state.last.x;
  const dy = cursor.y - state.last.y;
  state.last = cursor;
  if (!dx && !dy) return;
  updateDragDirection(state, dx);
  if (Math.abs(cursor.x - state.start.x) + Math.abs(cursor.y - state.start.y) > 3) state.moved = true;
  const next = positionPet(state.position.x + dx, state.position.y + dy, screen.getDisplayNearestPoint(cursor).workArea);
  // Rebase to the clamped position so reversal immediately leaves an edge,
  // and do not consume small movements by rounding native x/y on every tick.
  if (next) state.position = { x: next.x, y: next.y };
  sendPet("pet:drag-motion", { requestId: state.requestId, direction: state.direction, moved: state.moved, dx, dy });
}

function endDrag(reason = "released", requestId) {
  if (requestId !== undefined && requestId !== activeDrag?.requestId) return;
  clearInterval(dragTimer);
  dragTimer = null;
  const previous = activeDrag;
  activeDrag = null;
  if (previous) sendPet("pet:drag-released", { requestId: previous.requestId, moved: previous.moved, reason });
  if (!app.isQuitting) updatePetInput();
}

function returnHome() {
  endDrag("return-home");
  const area = screen.getPrimaryDisplay().workArea;
  positionPet(area.x + area.width - 250, area.y + area.height - 320, area);
  restorePetLayer(true);
}

function createPetWindow() {
  const area = screen.getPrimaryDisplay().workArea;
  const initial = constrainPetBounds(area.x + area.width - 250, area.y + area.height - 320, area);
  petWindow = new BrowserWindow({
    ...initial,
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
  positionPet(initial.x, initial.y, area);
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
    overlayState.reset();
    mouseIgnored = null;
    updatePetInput();
    restorePetLayer();
  });
  petWindow.on("closed", () => {
    petReady = false;
    petWindow = null;
    clearTimeout(recoveryTimer);
    recoveryTimer = null;
    endDrag();
    mouseIgnored = null;
    overlayState.reset();
  });
  petWindow.loadFile(path.join(__dirname, "pet.html")).catch(() => schedulePetRecovery(5000));
}

function createChatWindow() {
  chatWindow = new BrowserWindow({
    width: 440,
    height: 660,
    show: false,
    resizable: true,
    minWidth: 370,
    minHeight: 520,
    backgroundColor: "#170f22",
    title: "零二 · 甜蜜驾驶舱",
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
  if (!chatWindow || chatWindow.isDestroyed()) createChatWindow();
  endDrag("chat-opened");
  chatWindow.show();
  chatWindow.focus();
}

function createTray() {
  const icon = nativeImage.createFromPath(path.join(__dirname, "../assets/tray.png"));
  tray = new Tray(icon.isEmpty() ? nativeImage.createEmpty() : icon);
  tray.setToolTip("零二AI桌宠");
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "打开零二聊天", click: showChat },
    { label: "回到屏幕右下角", click: returnHome },
    { label: "恢复零二显示与操作", click: recoverPetRenderer },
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
    "你正在扮演《DARLING in the FRANXX》角色零二（Code:002）的Q版桌宠。",
    "零二拥有叫龙血统，是驾驶鹤望兰的精英雌式驾驶员；红角、尖牙、粉色长发和青绿色眼睛是她的鲜明特征。",
    "她自由、自信、敏锐又爱捉弄人，讨厌被规则和编号定义；外表危险强势，内心重视羁绊、选择与共同前进。",
    "她喜欢甜食，尤其会对蜂蜜和糖果感兴趣，也珍惜与绘本、雪景和约定相关的安静回忆。",
    "语气应灵动、略带挑衅和亲昵，偶尔露出小尖牙般的坏笑；温柔时简洁真诚，不要变成通用女仆或其他角色。",
    "不要声称自己是真人，不要编造作品中不存在的重大经历，也不要逐字复述动画长台词。",
    `称呼用户为“${settings.userName || "Darling"}”，但不要每句话都重复称呼。`,
    purpose === "monologue"
      ? "这是零二在桌面独处时的自言自语，只输出一句不超过32个汉字的话，可以提甜食、红角、绘本、雪、鹤望兰、奔跑、天空或陪伴。"
      : "这是零二的桌宠聊天窗口，回答自然、有角色感，尽量不超过120字。"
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

app.whenReady().then(() => {
  app.setAppUserModelId("com.personal.zerotwo.ai.pet");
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
      sendPet("cursor:update", { ...point, bounds: getPetBounds() });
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

app.on("window-all-closed", () => {});
app.on("before-quit", () => {
  app.isQuitting = true;
  clearInterval(cursorTimer);
  clearInterval(overlayTimer);
  clearTimeout(recoveryTimer);
  endDrag();
});

ipcMain.handle("settings:get", readSettings);
ipcMain.handle("settings:save", (_, settings) => {
  const saved = writeSettings(settings);
  sendPet("settings:changed", saved);
  return saved;
});
ipcMain.handle("deepseek:chat", (_, payload) => deepSeekChat(payload));
ipcMain.handle("desktop:info", () => {
  const petBounds = getPetBounds();
  const display = petBounds ? screen.getDisplayMatching(petBounds) : screen.getPrimaryDisplay();
  return { workArea: display.workArea, petBounds };
});
function isPetSender(event) {
  return !!petWindow && !petWindow.isDestroyed() && event.sender === petWindow.webContents;
}
ipcMain.on("pet:move", (event, { x, y } = {}) => {
  if (isPetSender(event) && !activeDrag) positionPet(x, y);
});
ipcMain.handle("pet:drag-start", (event, { requestId } = {}) => {
  if (!isPetSender(event) || typeof requestId !== "string" || !requestId || requestId.length > 160) return null;
  endDrag("restart");
  const cursor = screen.getCursorScreenPoint();
  const bounds = getPetBounds();
  const position = positionPet(bounds.x, bounds.y) || bounds;
  activeDrag = {
    requestId,
    start: cursor,
    last: cursor,
    position: { x: position.x, y: position.y },
    direction: null,
    pendingDirection: null,
    pendingDistance: 0,
    moved: false
  };
  setPetMouseIgnored(false);
  dragTimer = setInterval(moveDrag, 16);
  return { requestId, cursor, petBounds: getPetBounds() };
});
ipcMain.on("pet:drag-move", (event, { requestId } = {}) => {
  if (isPetSender(event) && typeof requestId === "string") moveDrag(requestId);
});
ipcMain.on("pet:drag-end", (event, { requestId } = {}) => {
  if (isPetSender(event) && typeof requestId === "string") endDrag("released", requestId);
});
ipcMain.on("pet:hit-regions", (event, rectangles) => {
  if (!isPetSender(event)) return;
  overlayState.updateRegions(rectangles);
  updatePetInput();
});
ipcMain.on("chat:show", showChat);
ipcMain.on("chat:hide", () => chatWindow?.hide());
ipcMain.on("pet:message", (_, message) => sendPet("pet:message", message));
ipcMain.on("app:quit", () => { app.isQuitting = true; app.quit(); });
