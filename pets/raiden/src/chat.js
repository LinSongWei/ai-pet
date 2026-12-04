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
    speaker.textContent = "将军";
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
  if (/团子|甜食|点心|吃/.test(text)) return "dango";
  if (/小说|看书|故事|阅读/.test(text)) return "novel";
  if (/跳舞|舞蹈/.test(text)) return "dance";
  if (/生气|无礼|惩罚|哼/.test(text)) return "angry";
  if (/害羞|脸红|不好意思/.test(text)) return "blush";
  if (/可爱|喜欢|抱抱|贴贴|摸摸/.test(text)) return "cute";
  if (/开心|高兴|快乐|真好/.test(text)) return "happy";
  return null;
}

async function loadSettings() {
  const settings = await window.raidenAPI.getSettings();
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
  await window.raidenAPI.saveSettings(settings);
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
  const result = await window.raidenAPI.chat(history, "chat");
  waiting.remove();
  addMessage("assistant", result.message, !result.ok);
  if (result.ok) {
    history.push({ role: "assistant", content: result.message });
    window.raidenAPI.sendToPet({ text: result.message, emotion: detectEmotion(result.message) });
  }
});

document.querySelectorAll(".quick-actions button").forEach((button) => {
  button.addEventListener("click", () => {
    input.value = button.dataset.prompt || "";
    window.raidenAPI.sendToPet({ text: "", emotion: button.dataset.emotion || "cute" });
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
