const messagesEl = document.getElementById("messages");
const form = document.getElementById("composer");
const input = document.getElementById("input");
const panel = document.getElementById("settings");
const fields = ["apiKey", "baseUrl", "model", "userName", "autoTalk", "autoTalkMinutes", "launchAtLogin"];
const history = [];

function addMessage(role, text, error = false) {
  const el = document.createElement("div");
  el.className = `message ${role}${error ? " error" : ""}`;
  if (role === "assistant") {
    const speaker = document.createElement("span");
    speaker.className = "speaker";
    speaker.textContent = "千织";
    el.appendChild(speaker);
  }
  el.appendChild(document.createTextNode(text));
  messagesEl.appendChild(el);
  messagesEl.scrollTop = messagesEl.scrollHeight;
  return el;
}

function addTyping() {
  const el = document.createElement("div");
  el.className = "message assistant typing";
  el.innerHTML = "<i></i><i></i><i></i>";
  messagesEl.appendChild(el);
  messagesEl.scrollTop = messagesEl.scrollHeight;
  return el;
}

function detectEmotion(text) {
  if (/设计|灵感|搭配|时尚/.test(text)) return "inspire";
  if (/尺寸|量|试穿|合身/.test(text)) return "measure";
  if (/裁剪|剪刀|布料/.test(text)) return "cut";
  if (/缝|针脚|衣服/.test(text)) return "sew";
  if (/袖|人偶|娃娃/.test(text)) return "tamoto";
  if (/咖啡|休息/.test(text)) return "coffee";
  if (/剑|战斗|赶出去|无礼/.test(text)) return "battle";
  if (/生气|烦|讨厌/.test(text)) return "annoyed";
  return null;
}

async function loadSettings() {
  const settings = await window.chioriAPI.getSettings();
  for (const key of fields) {
    const el = document.getElementById(key);
    if (el.type === "checkbox") el.checked = Boolean(settings[key]);
    else el.value = settings[key] ?? "";
  }
}

document.getElementById("settingsBtn").onclick = async () => {
  await loadSettings();
  panel.classList.remove("hidden");
};
document.getElementById("cancelSettings").onclick = () => panel.classList.add("hidden");
document.getElementById("saveSettings").onclick = async () => {
  const settings = {};
  for (const key of fields) {
    const el = document.getElementById(key);
    settings[key] = el.type === "checkbox" ? el.checked : el.type === "number" ? Number(el.value) : el.value.trim();
  }
  await window.chioriAPI.saveSettings(settings);
  panel.classList.add("hidden");
  addMessage("assistant", "设置已保存。现在可以继续聊天了。");
};

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const text = input.value.trim();
  if (!text) return;
  input.value = "";
  addMessage("user", text);
  history.push({ role: "user", content: text });
  const waiting = addTyping();
  const result = await window.chioriAPI.chat(history, "chat");
  waiting.remove();
  addMessage("assistant", result.message, !result.ok);
  if (result.ok) {
    history.push({ role: "assistant", content: result.message });
    window.chioriAPI.sendToPet({ text: result.message, emotion: detectEmotion(result.message) });
  }
});

document.querySelectorAll(".quick-actions button").forEach((button) => {
  button.addEventListener("click", () => {
    input.value = button.dataset.prompt || "";
    window.chioriAPI.sendToPet({ text: "", emotion: button.dataset.emotion || "inspect" });
    form.requestSubmit();
  });
});

input.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    form.requestSubmit();
  }
});

loadSettings();
