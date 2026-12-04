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
    speaker.textContent = "ZERO TWO";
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
  if (/蜂蜜|糖|甜|草莓/.test(text)) return "honey";
  if (/抱|靠近|陪着|想你/.test(text)) return "hug";
  if (/喜欢|爱|心动|亲/.test(text)) return "heart";
  if (/害羞|脸红|不好意思/.test(text)) return "blush";
  if (/生气|讨厌|烦|可恶/.test(text)) return "angry";
  if (/跑|追|抓到|快走/.test(text)) return "tease";
  if (/跳舞|音乐|开心|高兴/.test(text)) return "dance";
  if (/绘本|故事|读书|回忆/.test(text)) return "read";
  if (/雪|冬天|下雪/.test(text)) return "snow";
  if (/战斗|驾驶|鹤望兰|出发/.test(text)) return "battle";
  if (/困|睡|晚安|休息/.test(text)) return "doze";
  return null;
}

async function loadSettings() {
  const settings = await window.zeroTwoAPI.getSettings();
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
  await window.zeroTwoAPI.saveSettings(settings);
  panel.classList.add("hidden");
  addMessage("assistant", "连接保存好了。下次可别让我等太久，Darling。");
};

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const text = input.value.trim();
  if (!text) return;
  input.value = "";
  addMessage("user", text);
  history.push({ role: "user", content: text });
  const waiting = addTyping();
  const result = await window.zeroTwoAPI.chat(history, "chat");
  waiting.remove();
  addMessage("assistant", result.message, !result.ok);
  if (result.ok) {
    history.push({ role: "assistant", content: result.message });
    window.zeroTwoAPI.sendToPet({ text: result.message, emotion: detectEmotion(result.message) });
  }
});

document.querySelectorAll(".quick-actions button").forEach((button) => {
  button.addEventListener("click", () => {
    input.value = button.dataset.prompt || "";
    window.zeroTwoAPI.sendToPet({ text: "", emotion: button.dataset.emotion || "smug" });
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
