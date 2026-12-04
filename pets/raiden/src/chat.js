"use strict";

const api = window.raidenAPI;
const byId = (id) => document.getElementById(id);
const messagesEl = byId("messages");
const form = byId("composer");
const input = byId("input");
const sendButton = byId("sendBtn");
const chatNotice = byId("chatNotice");
const connectionState = byId("connectionState");
const quickActions = Array.from(document.querySelectorAll(".quick-actions button"));
const panel = byId("settings");
const settingsForm = byId("settingsForm");
const settingsButton = byId("settingsBtn");
const closeButton = byId("cancelSettings");
const saveButton = byId("saveSettings");
const revealKey = byId("revealKey");
const settingsStatus = byId("settingsStatus");
const fields = Object.fromEntries([
  "apiKey", "baseUrl", "model", "userName", "autoTalk", "autoTalkMinutes", "launchAtLogin"
].map((id) => [id, byId(id)]));
const history = [];
let pending = false;
let composing = false;
let settingsEpoch = 0;
let settingsReady = false;
let saving = false;
let previousInterval = 5;

function showNotice(element, text = "", kind = "info") {
  if (!element) return;
  element.dataset.kind = kind;
  element.textContent = text;
}

function scrollToLatest() {
  messagesEl.scrollTop = messagesEl.scrollHeight;
}

function addMessage(role, text, error = false) {
  const el = document.createElement("div");
  el.className = `message ${role}${error ? " error" : ""}`;
  const speaker = document.createElement("span");
  speaker.className = "speaker";
  speaker.textContent = error ? "连接提示" : role === "assistant" ? "将军" : "你";
  const content = document.createElement("div");
  content.className = "message-text";
  // Neither provider text nor user input is rendered as HTML.
  content.textContent = text;
  el.append(speaker, content);
  messagesEl.appendChild(el);
  scrollToLatest();
}

function addTyping() {
  const el = document.createElement("div");
  el.className = "message assistant typing";
  el.setAttribute("aria-label", "将军正在回复");
  for (let idx = 0; idx < 3; idx += 1) {
    const dot = document.createElement("i");
    dot.setAttribute("aria-hidden", "true");
    el.appendChild(dot);
  }
  messagesEl.appendChild(el);
  scrollToLatest();
  return el;
}

function detectEmotion(text) {
  if (/团子|甜食|点心|吃/.test(text)) return "dango";
  if (/小说|看书|故事|阅读/.test(text)) return "novel";
  if (/跳舞|舞蹈/.test(text)) return "dance";
  if (/生气|无礼|惩罚|哼/.test(text)) return "angry";
  if (/害羞|脸红|不好意思/.test(text)) return "blush";
  if (/可爱|喜欢|抱抱|贴贴|摸摸/.test(text)) return "cute";
  if (/开心|高兴|快乐|真好/.test(text)) return "happy";
  return null;
}

function setConnectionState(settings) {
  const configured = typeof settings?.apiKey === "string" && Boolean(settings.apiKey.trim());
  connectionState.dataset.state = !settings ? "unknown" : configured ? "configured" : "missing";
  connectionState.textContent = !settings ? "未读取" : configured ? "已配置" : "未配置";
}

function setKeyVisible(visible) {
  fields.apiKey.type = visible ? "text" : "password";
  const label = `${visible ? "隐藏" : "显示"} API Key`;
  revealKey.setAttribute("aria-pressed", String(visible));
  revealKey.setAttribute("aria-label", label);
  revealKey.title = label;
  const visualLabel = revealKey.querySelector("[data-key-label]");
  if (visualLabel) visualLabel.textContent = visible ? "隐藏" : "显示";
}

function updateSettingsControls() {
  for (const field of Object.values(fields)) field.disabled = saving || !settingsReady;
  fields.autoTalkMinutes.disabled ||= !fields.autoTalk.checked;
  revealKey.disabled = saving || !settingsReady;
  saveButton.disabled = saving || !settingsReady;
  closeButton.disabled = saving;
  settingsForm.dataset.state = saving ? "saving" : settingsReady ? "ready" : "loading";
}

function fillSettings(settings) {
  for (const [name, field] of Object.entries(fields)) {
    if (field.type === "checkbox") field.checked = Boolean(settings[name]);
    else field.value = settings[name] ?? "";
  }
  const minutes = Number(settings.autoTalkMinutes);
  previousInterval = Number.isInteger(minutes) && minutes >= 1 && minutes <= 120 ? minutes : 5;
  if (!fields.autoTalkMinutes.value) fields.autoTalkMinutes.value = String(previousInterval);
}

async function openSettings() {
  if (panel.open) return;
  const epoch = ++settingsEpoch;
  settingsReady = false;
  setKeyVisible(false);
  showNotice(settingsStatus, "正在读取本机配置…", "busy");
  updateSettingsControls();
  panel.showModal();
  try {
    const settings = await api.getSettings();
    if (!panel.open || epoch !== settingsEpoch) return;
    if (!settings || typeof settings !== "object") throw new Error("Settings unavailable");
    fillSettings(settings);
    setConnectionState(settings);
    settingsReady = true;
    showNotice(settingsStatus);
  } catch {
    if (panel.open && epoch === settingsEpoch) {
      settingsForm.dataset.state = "error";
      showNotice(settingsStatus, "读取配置失败。请关闭设置后重试。", "error");
    }
    return;
  }
  updateSettingsControls();
}

settingsButton.addEventListener("click", openSettings);
closeButton.addEventListener("click", () => { if (!saving) panel.close(); });
panel.addEventListener("cancel", (event) => { if (saving) event.preventDefault(); });
panel.addEventListener("close", () => {
  if (panel.open) return;
  settingsEpoch += 1;
  settingsReady = false;
  // The next visit reads from disk again. Do not leave the key in a hidden input.
  setKeyVisible(false);
  fields.apiKey.value = "";
  settingsButton.focus();
});
revealKey.addEventListener("click", () => setKeyVisible(fields.apiKey.type === "password"));
window.addEventListener("blur", () => setKeyVisible(false));
fields.autoTalk.addEventListener("change", updateSettingsControls);

settingsForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (saving || !settingsReady || !panel.open || !settingsForm.reportValidity()) return;
  const settings = {};
  for (const [name, field] of Object.entries(fields)) {
    if (field.type === "checkbox") settings[name] = field.checked;
    else if (field.type === "number") {
      const minutes = Number(field.value);
      settings[name] = Number.isInteger(minutes) && minutes >= 1 && minutes <= 120 ? minutes : previousInterval;
    } else settings[name] = field.value.trim();
  }
  saving = true;
  showNotice(settingsStatus, "正在保存配置…", "busy");
  updateSettingsControls();
  try {
    const saved = await api.saveSettings(settings);
    if (!saved || typeof saved !== "object") throw new Error("Settings were not persisted");
    setConnectionState(saved);
    panel.close();
    showNotice(chatNotice, "配置已保存。", "success");
  } catch {
    // Never show the exception; an IPC error could contain values or a local path.
    showNotice(settingsStatus, "未能保存配置，请稍后再试。", "error");
  } finally {
    saving = false;
    if (!panel.open) settingsReady = false;
    updateSettingsControls();
  }
});

function updateComposerControls() {
  sendButton.disabled = pending || composing || !input.value.trim();
  for (const button of quickActions) button.disabled = pending || composing;
  form.setAttribute("aria-busy", String(pending));
}

function reportChatError(code) {
  // Provider messages can echo request data; keep feedback useful without displaying raw details.
  const hints = {
    NO_API_KEY: "请先打开右上角设置，填写你的 DeepSeek API Key。快捷动作不需要密钥。",
    TIMEOUT: "将军的回复等得有些久。请检查网络，稍后再试。",
    EMPTY_RESPONSE: "模型没有返回文字。可以重试，或在设置中换一个可用模型。",
    API_ERROR: "连接模型失败。请检查网络、API Key、接口地址和模型名称。"
  };
  addMessage("assistant", Object.hasOwn(hints, code) ? hints[code] : "这次没有收到回复。请稍后再试。", true);
}

function signalPet(payload) {
  // A closed pet window should not discard a successful chat reply.
  try { api.sendToPet(payload); } catch { /* overlay unavailable */ }
}

async function sendMessage(text, quickEmotion = null) {
  if (!text || pending || composing) return;
  pending = true;
  updateComposerControls();
  showNotice(chatNotice);
  if (quickEmotion) signalPet({ text: "", emotion: quickEmotion });
  addMessage("user", text);
  const waiting = addTyping();
  const turn = { role: "user", content: text };
  let result;
  try {
    result = await api.chat([...history, turn], "chat");
  } catch {
    result = null;
  } finally {
    waiting.remove();
    pending = false;
    updateComposerControls();
  }
  const reply = typeof result?.message === "string" ? result.message.trim() : "";
  if (!result?.ok || !reply) {
    reportChatError(result?.code);
    return;
  }
  addMessage("assistant", reply);
  history.push(turn, { role: "assistant", content: reply });
  if (history.length > 14) history.splice(0, history.length - 14);
  signalPet({ text: reply, emotion: detectEmotion(reply) });
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const text = input.value.trim();
  if (!text || pending || composing) return;
  input.value = "";
  input.focus();
  return sendMessage(text);
});

for (const button of quickActions) {
  button.addEventListener("click", () => sendMessage(
    (button.dataset.prompt ?? "").trim(), button.dataset.emotion || "cute"
  ));
}

input.addEventListener("input", updateComposerControls);
input.addEventListener("compositionstart", () => { composing = true; updateComposerControls(); });
input.addEventListener("compositionend", () => { composing = false; updateComposerControls(); });
input.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" || event.shiftKey || event.isComposing || event.keyCode === 229 || composing) return;
  event.preventDefault();
  if (!sendButton.disabled) form.requestSubmit();
});

setKeyVisible(false);
updateSettingsControls();
updateComposerControls();
const initialEpoch = settingsEpoch;
Promise.resolve().then(() => api.getSettings()).then((settings) => {
  if (initialEpoch === settingsEpoch) setConnectionState(settings);
}).catch(() => {
  if (initialEpoch === settingsEpoch) setConnectionState(null);
});
