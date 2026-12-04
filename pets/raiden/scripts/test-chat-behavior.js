"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

class Element {
  constructor(tagName = "div", type = "") {
    this.tagName = tagName;
    this.type = type;
    this.value = "";
    this.className = "";
    this.textContent = "";
    this.dataset = {};
    this.attributes = {};
    this.listeners = new Map();
    this.children = [];
    this.open = false;
    this.disabled = false;
    this.checked = false;
    this.valid = true;
  }
  setAttribute(name, value) { this.attributes[name] = value; }
  set innerHTML(_) { assert.fail("chat must use text-only DOM APIs"); }
  querySelector(selector) { return selector === "[data-key-label]" ? this.keyLabel : null; }
  addEventListener(name, listener) { this.listeners.set(name, listener); }
  appendChild(child) { this.children.push(child); child.parent = this; }
  append(...children) { children.forEach((child) => this.appendChild(child)); }
  remove() { if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1); }
  focus() { this.focused = true; }
  reportValidity() { return this.valid; }
  requestSubmit() { this.submission = this.emit("submit").result; }
  showModal() { assert.equal(this.open, false); this.open = true; }
  close() { this.open = false; this.emit("close"); }
  emit(name, detail = {}) {
    const event = { ...detail, preventDefault() { this.defaultPrevented = true; } };
    return { event, result: this.listeners.get(name)?.(event) };
  }
}

const ids = ["messages", "composer", "input", "sendBtn", "chatNotice", "connectionState", "settings", "settingsForm",
  "settingsBtn", "cancelSettings", "saveSettings", "revealKey", "settingsStatus", "apiKey", "baseUrl", "model", "userName",
  "autoTalk", "autoTalkMinutes", "launchAtLogin"];
const dom = Object.fromEntries(ids.map((id) => [id, new Element()]));
dom.apiKey.type = "password";
dom.autoTalk.type = dom.launchAtLogin.type = "checkbox";
dom.autoTalkMinutes.type = "number";
dom.revealKey.keyLabel = new Element("span");
const quick = new Element("button");
quick.dataset.prompt = "要一起吃三彩团子吗？";
quick.dataset.emotion = "dango";
const document = {
  getElementById: (id) => dom[id],
  querySelectorAll: (selector) => selector === ".quick-actions button" ? [quick] : [],
  createElement: (tagName) => new Element(tagName)
};

const original = { apiKey: "example-fixture-not-a-secret", baseUrl: "https://api.deepseek.com", model: "deepseek-v4-flash",
  userName: "旅行者", autoTalk: true, autoTalkMinutes: 17, launchAtLogin: false };
const api = { getSettings: async () => ({ ...original }), saveSettings: async (settings) => settings };
const calls = [];
const petMessages = [];
let reply = async () => ({ ok: true, message: "那就一起吃团子吧。" });
api.chat = (history, purpose) => { calls.push({ history, purpose }); return reply(); };
api.sendToPet = (message) => petMessages.push(message);
const source = fs.readFileSync(path.resolve(__dirname, "../src/chat.js"), "utf8");
const turns = () => dom.messages.children.filter((node) => !node.className.includes("typing"));
const lastText = () => turns().at(-1).children[1].textContent;
const settle = () => new Promise((resolve) => setImmediate(resolve));

async function run() {
  const initial = deferred();
  let shouldHold = true;
  api.getSettings = () => shouldHold ? initial.promise : Promise.resolve({ ...original });
  const window = Object.assign(new Element("window"), { raidenAPI: api });
  vm.runInNewContext(source, { window, document });
  await settle();
  assert.equal(dom.sendBtn.disabled, true, "empty composer does not offer send");

  // A delayed boot-time status must not overwrite a newer settings load.
  shouldHold = false;
  await dom.settingsBtn.emit("click").result;
  assert.equal(dom.settings.open, true);
  assert.equal(dom.connectionState.textContent, "已配置");
  assert.equal(dom.connectionState.dataset.state, "configured");
  assert.equal(dom.apiKey.value, original.apiKey);
  initial.resolve({ ...original, apiKey: "" });
  await settle();
  assert.equal(dom.connectionState.dataset.state, "configured");
  dom.revealKey.emit("click");
  assert.equal(dom.apiKey.type, "text");
  assert.equal(dom.revealKey.attributes["aria-pressed"], "true");
  window.emit("blur");
  assert.equal(dom.apiKey.type, "password", "switching to another app masks the key again");
  dom.revealKey.emit("click");
  dom.cancelSettings.emit("click");
  assert.equal(dom.settings.open, false);
  assert.equal(dom.apiKey.type, "password");
  assert.equal(dom.apiKey.value, "");
  assert.equal(dom.settingsBtn.focused, true);

  const staleOpen = deferred();
  api.getSettings = () => staleOpen.promise;
  const openPromise = dom.settingsBtn.emit("click").result;
  assert.equal(dom.settingsForm.dataset.state, "loading");
  assert.equal(dom.saveSettings.disabled, true);
  dom.cancelSettings.emit("click");
  staleOpen.resolve(original);
  await openPromise;
  assert.equal(dom.apiKey.value, "", "closed settings did not apply stale read");

  api.getSettings = async () => { throw new Error(original.apiKey); };
  await dom.settingsBtn.emit("click").result;
  assert.equal(dom.settingsForm.dataset.state, "error");
  assert.equal(dom.saveSettings.disabled, true);
  assert(!dom.settingsStatus.textContent.includes(original.apiKey));
  dom.settings.close();

  api.getSettings = async () => ({ ...original });
  await dom.settingsBtn.emit("click").result;
  dom.autoTalk.checked = false;
  dom.autoTalk.emit("change");
  assert.equal(dom.autoTalkMinutes.disabled, true);
  dom.apiKey.value = " ";
  dom.baseUrl.value = " http://127.0.0.1:1234/v1 ";
  dom.autoTalkMinutes.value = "";
  api.saveSettings = async () => { throw new Error(original.apiKey); };
  await dom.settingsForm.emit("submit").result;
  assert.equal(dom.settings.open, true);
  assert.equal(dom.saveSettings.disabled, false);
  assert.equal(dom.settingsStatus.dataset.kind, "error");
  assert(!dom.settingsStatus.textContent.includes(original.apiKey));

  const saving = deferred();
  api.saveSettings = (settings) => { saving.input = settings; return saving.promise; };
  const savePromise = dom.settingsForm.emit("submit").result;
  assert.equal(dom.settingsForm.dataset.state, "saving");
  assert.equal(dom.settings.emit("cancel").event.defaultPrevented, true);
  assert.equal(saving.input.autoTalk, false);
  assert.equal(saving.input.autoTalkMinutes, 17);
  assert.equal(saving.input.baseUrl, "http://127.0.0.1:1234/v1");
  saving.resolve(saving.input);
  await savePromise;
  assert.equal(dom.settings.open, false);
  assert.equal(dom.connectionState.textContent, "未配置");
  assert.equal(dom.chatNotice.dataset.kind, "success");
  assert.equal(turns().length, 0, "saving settings is not a chat message");

  dom.input.value = "我的中文草稿 <span>继续</span>";
  dom.input.emit("input");
  dom.input.emit("compositionstart");
  assert.equal(dom.sendBtn.disabled, true);
  dom.input.emit("keydown", { key: "Enter", isComposing: true });
  dom.input.emit("keydown", { key: "Enter", keyCode: 229 });
  assert.equal(calls.length, 0, "CJK composition Enter never sends");
  dom.input.emit("compositionend");
  assert.equal(dom.sendBtn.disabled, false);
  const newline = dom.input.emit("keydown", { key: "Enter", shiftKey: true });
  assert(!newline.event.defaultPrevented, "Shift + Enter is available for a newline");

  const quickWait = deferred();
  reply = () => quickWait.promise;
  const quickPromise = quick.emit("click").result;
  assert.equal(dom.input.value, "我的中文草稿 <span>继续</span>");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].purpose, "chat");
  assert.equal(calls[0].history[0].content, quick.dataset.prompt);
  assert.equal(quick.disabled, true);
  assert.equal(dom.sendBtn.disabled, true);
  assert.equal(dom.messages.children.at(-1).children.length, 3);
  assert.equal(petMessages.at(-1).emotion, "dango");
  dom.composer.emit("submit");
  assert.equal(calls.length, 1, "duplicate send blocked while awaiting model");
  quickWait.resolve({ ok: false, code: "NO_API_KEY", message: original.apiKey });
  await quickPromise;
  assert(!quick.disabled);
  assert(lastText().includes("填写你的 DeepSeek API Key"));
  assert(!lastText().includes(original.apiKey));
  assert.equal(dom.messages.children.some((node) => node.className.includes("typing")), false);

  reply = async () => ({ ok: true, message: "一起吃团子吧。<b>保留为纯文本</b>" });
  const send = dom.input.emit("keydown", { key: "Enter" });
  assert.equal(send.event.defaultPrevented, true);
  await dom.composer.submission;
  assert.equal(dom.input.value, "");
  assert.equal(calls[1].history.length, 1, "failed quick prompt is not model context");
  assert.equal(calls[1].history[0].content, "我的中文草稿 <span>继续</span>");
  assert.equal(lastText(), "一起吃团子吧。<b>保留为纯文本</b>");
  assert.equal(petMessages.at(-1).text, lastText());
  assert.equal(petMessages.at(-1).emotion, "dango");

  reply = async () => { throw new Error("unexpected IPC failure"); };
  dom.input.value = "重试验证";
  await dom.composer.emit("submit").result;
  assert.equal(calls.at(-1).history.length, 3);
  assert(lastText().includes("请稍后再试"));
  assert.equal(dom.composer.attributes["aria-busy"], "false");
  console.log("PASS: chat feedback and pet sync, CJK IME, quick draft retention, request gating, private settings load/save, and recovery after asynchronous errors.");
}

run().catch((error) => { console.error(error); process.exitCode = 1; });
