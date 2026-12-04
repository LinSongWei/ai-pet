const pet = document.getElementById("pet");
const petCanvas = document.getElementById("petCanvas");
const petContext = petCanvas.getContext("2d", { alpha: true });
const frameBuffer = document.createElement("canvas");
frameBuffer.width = petCanvas.width;
frameBuffer.height = petCanvas.height;
const frameBufferContext = frameBuffer.getContext("2d", { alpha: true });
const bubble = document.getElementById("bubble");
const mood = document.getElementById("mood");
const effects = document.getElementById("effects");

const CELL_W = 192;
const CELL_H = 208;
const seq = (...frames) => frames;
const idlePause = Array(28).fill(0);
const LIFE_MIN_DELAY = 11500;
const LIFE_DELAY_RANGE = 17500;
const LIFE_MOVE_CHANCE = 0.36;
const LIFE_DASH_CHANCE = 0.12;
const LIFE_ACTIONS = Object.freeze([
  "honey", "strawberry", "candy", "kiss", "blush", "hug", "heart",
  "smug", "tease", "tongue", "pout", "angry", "hop", "dance", "stretch",
  "salute", "battle", "victory", "command", "read", "hugBook", "snow",
  "bird", "relieved", "doze"
]);

const states = {
  idle: {
    row: 0,
    fps: 4,
    sequence: [
      ...idlePause, 1, 2, 1, 0,
      ...idlePause.slice(0, 20), 3, 4, 5, 4, 3, 0,
      ...idlePause.slice(0, 14), 6, 7, 6, 0
    ]
  },
  runRight: { row: 1, fps: 13, frames: 8 },
  runLeft: { row: 2, fps: 13, frames: 8 },
  honey: { row: 3, fps: 4.5, sequence: seq(0, 0, 1, 1, 0) },
  strawberry: { row: 3, fps: 4, sequence: seq(2, 2, 3, 2) },
  candy: { row: 3, fps: 4.5, sequence: seq(3, 3, 2, 3) },
  kiss: { row: 3, fps: 5, sequence: seq(4, 4, 7, 4) },
  blush: { row: 3, fps: 4, sequence: seq(5, 5, 4, 5) },
  hug: { row: 3, fps: 4, sequence: seq(6, 6, 7, 6) },
  heart: { row: 3, fps: 5, sequence: seq(7, 7, 4, 7) },
  smug: { row: 4, fps: 4, sequence: seq(0, 0, 1, 0) },
  tease: { row: 4, fps: 5, sequence: seq(1, 1, 2, 1) },
  tongue: { row: 4, fps: 5, sequence: seq(2, 2, 1, 2) },
  pout: { row: 4, fps: 4, sequence: seq(3, 3, 4, 3) },
  angry: { row: 4, fps: 6, sequence: seq(4, 4, 3, 4) },
  hop: { row: 4, fps: 6, sequence: seq(5, 5, 6, 5) },
  dance: { row: 4, fps: 6, sequence: seq(6, 5, 6, 7) },
  stretch: { row: 4, fps: 4, sequence: seq(7, 7, 6, 7) },
  salute: { row: 5, fps: 4, sequence: seq(0, 0, 7, 0) },
  battle: { row: 5, fps: 9, sequence: seq(1, 2, 3, 4, 5, 6, 7) },
  dodge: { row: 5, fps: 8, sequence: seq(1, 2, 1, 2) },
  strike: { row: 5, fps: 9, sequence: seq(2, 3, 4, 5, 6) },
  victory: { row: 5, fps: 4, sequence: seq(6, 6, 7, 6) },
  command: { row: 5, fps: 5, sequence: seq(7, 7, 0, 7) },
  read: { row: 6, fps: 3.6, sequence: seq(0, 0, 1, 0) },
  hugBook: { row: 6, fps: 3.5, sequence: seq(2, 2, 1, 2) },
  snow: { row: 6, fps: 3.5, sequence: seq(3, 3, 6, 3) },
  lonely: { row: 6, fps: 3, sequence: seq(4, 4, 2, 4) },
  bird: { row: 6, fps: 4.5, sequence: seq(5, 5, 3, 5) },
  relieved: { row: 6, fps: 3.5, sequence: seq(6, 6, 2, 6) },
  doze: { row: 6, fps: 2.4, sequence: seq(7, 7, 6, 7) }
};

let current = "idle";
let frame = 0;
let lastFrame = 0;
let drag = null;
// Include the document time origin so an old renderer's messages cannot
// match a new drag after a recovery reload.
let dragSequence = 0;
const dragSession = performance.timeOrigin;
let roaming = false;
let roamGeneration = 0;
let stateGeneration = 0;
let busyUntil = 0;
let settings = { autoTalk: true, autoTalkMinutes: 5 };
let bubbleTimer;
let bubblePriority = 0;
let bubbleVisibleUntil = 0;
let bubbleRevision = 0;
let cursorPlaying = false;
let lastSpark = 0;
let lastRunDust = 0;
let displayedFrame = "";
let pendingFrame = [0, 0];
let atlasReady = false;

// The native host retains a baseline around the stationary sprite, and the
// renderer can extend it for the small transform in the cursor-play pose.
let hitUpdatePending = false;
function scheduleHitRegionUpdate() {
  if (!window.zeroTwoAPI.setHitRegions || hitUpdatePending) return;
  hitUpdatePending = true;
  requestAnimationFrame(() => {
    hitUpdatePending = false;
    const rect = pet.getBoundingClientRect();
    window.zeroTwoAPI.setHitRegions([{ x: rect.left, y: rect.top, width: rect.width, height: rect.height }]);
  });
}
if (typeof ResizeObserver !== "undefined") new ResizeObserver(scheduleHitRegionUpdate).observe(pet);
if (typeof MutationObserver !== "undefined") new MutationObserver(scheduleHitRegionUpdate).observe(pet, {
  attributes: true, attributeFilter: ["class", "style"]
});
window.addEventListener("resize", scheduleHitRegionUpdate);
scheduleHitRegionUpdate();

const atlas = new Image();
atlas.decoding = "sync";
atlas.onload = () => {
  atlasReady = true;
  displayedFrame = "";
  displayFrame(...pendingFrame);
};
atlas.src = "../assets/spritesheet.png";

function displayFrame(row, column) {
  pendingFrame = [row, column];
  if (!atlasReady) return;
  const key = `${row}:${column}`;
  if (displayedFrame === key) return;
  displayedFrame = key;
  // Compose the next sprite away from the visible canvas, then replace the
  // complete canvas in one operation. On some transparent Windows/Electron
  // surfaces, clearRect followed by drawImage can briefly retain pixels from
  // the prior pose, which looks like a duplicate face, hand or hair fragment.
  frameBufferContext.clearRect(0, 0, CELL_W, CELL_H);
  frameBufferContext.drawImage(
    atlas,
    column * CELL_W,
    row * CELL_H,
    CELL_W,
    CELL_H,
    0,
    0,
    CELL_W,
    CELL_H
  );
  petContext.save();
  petContext.globalCompositeOperation = "copy";
  petContext.drawImage(frameBuffer, 0, 0);
  petContext.restore();
}

function setState(name, duration = 0, options = {}) {
  const next = states[name] ? name : "idle";
  const sameState = current === next;
  current = next;
  if (!sameState || options.restart) frame = 0;
  pet.dataset.state = current;
  if (duration) {
    const generation = ++stateGeneration;
    busyUntil = Math.max(busyUntil, performance.now() + duration);
    setTimeout(() => {
      if (stateGeneration === generation && !drag && !roaming && !cursorPlaying) {
        busyUntil = 0;
        setState("idle", 0, { restart: true });
      }
    }, duration);
  } else if (options.cancelTimer) {
    stateGeneration += 1;
    busyUntil = 0;
  }
}

function animate(now) {
  const state = states[current];
  if (now - lastFrame > 1000 / state.fps) {
    const frames = state.sequence || Array.from({ length: state.frames }, (_, i) => i);
    frame = (frame + 1) % frames.length;
    displayFrame(state.row, frames[frame]);
    lastFrame = now;
  }
  requestAnimationFrame(animate);
}
displayFrame(0, 0);
requestAnimationFrame(animate);

function speechDuration(text) {
  const length = Array.from(String(text || "")).length;
  return Math.max(6500, Math.min(18000, 3200 + length * 115));
}

function speak(text, duration = speechDuration(text), priority = 1) {
  const content = String(text || "").trim();
  if (!content) return false;
  const now = performance.now();
  if (now < bubbleVisibleUntil && priority < bubblePriority) return false;
  clearTimeout(bubbleTimer);
  const revision = ++bubbleRevision;
  bubblePriority = priority;
  bubbleVisibleUntil = now + duration;
  bubble.textContent = content;
  bubble.classList.remove("hidden");
  bubbleTimer = setTimeout(() => {
    if (revision !== bubbleRevision) return;
    bubble.classList.add("hidden");
    bubblePriority = 0;
    bubbleVisibleUntil = 0;
  }, duration);
  return true;
}

function emitParticles(symbols = ["✦"], count = 7, color = "#ff5d8f") {
  for (let i = 0; i < count; i += 1) {
    const particle = document.createElement("i");
    particle.textContent = symbols[i % symbols.length];
    particle.style.setProperty("--x", `${52 + Math.random() * 102}px`);
    particle.style.setProperty("--y", `${86 + Math.random() * 98}px`);
    particle.style.setProperty("--dx", `${-38 + Math.random() * 76}px`);
    particle.style.setProperty("--delay", `${Math.random() * 0.42}s`);
    particle.style.setProperty("--color", color);
    effects.appendChild(particle);
    setTimeout(() => particle.remove(), 1800);
  }
}

function setMood(symbol, duration) {
  mood.textContent = symbol;
  setTimeout(() => { if (!cursorPlaying) mood.textContent = ""; }, duration);
}

function activity(type) {
  if (drag || roaming) return;
  const actions = {
    honey() {
      setState("honey", 7200, { restart: true });
      setMood("🍯", 5200);
      speak("甜一点有什么不好？你也尝尝，Darling。 ");
    },
    strawberry() {
      setState("strawberry", 6500, { restart: true });
      setMood("🍓", 4700);
      speak("这一颗归我。下一颗……看你表现。 ");
    },
    candy() {
      setState("candy", 6500, { restart: true });
      emitParticles(["●", "✦"], 7, "#ff86aa");
      speak("藏糖的位置被我发现了哦。 ");
    },
    kiss() {
      setState("kiss", 5600, { restart: true });
      emitParticles(["♥", "♡"], 9, "#ff507d");
      speak("接好——丢了可不补。 ");
    },
    blush() {
      setState("blush", 5600, { restart: true });
      setMood("♥", 4300);
      speak("别盯着看……我的角都要发热了。 ");
    },
    hug() {
      setState("hug", 6200, { restart: true });
      emitParticles(["♥", "✦"], 9);
      speak("过来一点。只借你抱一下。 ");
    },
    heart() {
      setState("heart", 5600, { restart: true });
      emitParticles(["♥", "♡", "✦"], 11);
      speak("抓到你了，我的 Darling。 ");
    },
    smug() {
      setState("smug", 5800, { restart: true });
      speak("跟得上我吗？可别只会看着。 ");
    },
    tease() {
      setState("tease", 5800, { restart: true });
      speak("就是你。今天也被我逮到了。 ");
    },
    tongue() {
      setState("tongue", 5200, { restart: true });
      emitParticles(["✦"], 5);
      speak("略——想抓我就来试试。 ");
    },
    pout() {
      setState("pout", 5700, { restart: true });
      setMood("…", 4300);
      speak("哼，你刚才是不是把我忘了？ ");
    },
    angry() {
      setState("angry", 5600, { restart: true });
      setMood("!", 4300);
      emitParticles(["✦", "!"], 8, "#f43d4f");
      speak("再捣乱，我的角可不只是装饰。 ");
    },
    hop() {
      setState("hop", 5000, { restart: true });
      emitParticles(["✦", "♪"], 8);
      speak("好天气就该跳高一点。 ");
    },
    dance() {
      setState("dance", 7600, { restart: true });
      emitParticles(["♪", "♫", "♥"], 12, "#ff75a6");
      speak("只跳一小段。视线不准移开。 ");
    },
    stretch() {
      setState("stretch", 5600, { restart: true });
      speak("坐太久会生锈的。陪我跑一圈？ ");
    },
    salute() {
      setState("salute", 5200, { restart: true });
      speak("Code:002，准备好了。 ");
    },
    battle() {
      setState("battle", 6500, { restart: true });
      emitParticles(["╱", "✦", "◆"], 12, "#ff324f");
      speak("把路让开。接下来交给我。 ");
    },
    victory() {
      setState("victory", 5400, { restart: true });
      emitParticles(["✦", "★"], 9, "#ffcf5a");
      speak("当然会赢。你在怀疑谁呀？ ");
    },
    command() {
      setState("command", 5600, { restart: true });
      speak("目标就在前面。一起冲过去，Darling。 ");
    },
    read() {
      setState("read", 8200, { restart: true });
      speak("这个故事……我想再看一遍。 ");
    },
    hugBook() {
      setState("hugBook", 7600, { restart: true });
      speak("有些约定，记住了就不会消失。 ");
    },
    snow() {
      setState("snow", 7200, { restart: true });
      emitParticles(["❄", "·"], 9, "#d8f3ff");
      speak("如果现在下雪，你会陪我看多久？ ");
    },
    bird() {
      setState("bird", 6500, { restart: true });
      emitParticles(["⌁", "✦"], 6, "#f8f2ff");
      speak("小家伙，你也在找自己的天空吗？ ");
    },
    relieved() {
      setState("relieved", 6500, { restart: true });
      speak("嗯。你还在这里，这就够了。 ");
    },
    doze() {
      setState("doze", 9000, { restart: true });
      setMood("Zz", 7200);
      speak("只闭一会儿眼……不许偷偷走。 ");
    }
  };
  (actions[type] || actions.smug)();
}

function moveSegment(start, target, duration, generation) {
  return new Promise((resolve) => {
    const began = performance.now();
    function step(now) {
      if (generation !== roamGeneration || drag) return resolve(false);
      const t = Math.min(1, (now - began) / duration);
      const smooth = t * t * (3 - 2 * t);
      window.zeroTwoAPI?.movePet?.(
        start.x + (target.x - start.x) * smooth,
        start.y + (target.y - start.y) * smooth
      );
      if (now - lastRunDust > 145) {
        emitParticles(["·"], 1, "rgba(255,111,148,.68)");
        lastRunDust = now;
      }
      if (t < 1) requestAnimationFrame(step);
      else resolve(true);
    }
    requestAnimationFrame(step);
  });
}

async function roam({ bursts = 1, fast = false } = {}) {
  if (roaming || drag) return;
  roaming = true;
  cursorPlaying = false;
  stateGeneration += 1;
  busyUntil = Infinity;
  const generation = ++roamGeneration;
  try {
    for (let i = 0; i < bursts; i += 1) {
      const info = await window.zeroTwoAPI.getDesktop();
      if (!info?.petBounds || generation !== roamGeneration) break;
      const area = info.workArea;
      const start = info.petBounds;
      const target = {
        x: area.x + 20 + Math.random() * Math.max(20, area.width - start.width - 40),
        y: area.y + area.height - start.height - 10 - Math.random() * 120
      };
      setState(target.x > start.x ? "runRight" : "runLeft", 0, { restart: true });
      pet.classList.toggle("rush", fast);
      const distance = Math.hypot(target.x - start.x, target.y - start.y);
      const duration = fast
        ? Math.min(3600, Math.max(900, distance * 2.15))
        : Math.min(7000, Math.max(1800, distance * 4.1));
      if (!await moveSegment(start, target, duration, generation)) break;
    }
  } finally {
    if (generation === roamGeneration) {
      roaming = false;
      busyUntil = 0;
      pet.classList.remove("rush");
      setState("idle", 0, { restart: true });
    }
  }
}

function wildDash() {
  if (drag || roaming) return;
  setState("tease", 900, { restart: true });
  emitParticles(["✦", "♥"], 6);
  speak("抓得到我，就给你一颗糖。", 4200);
  setTimeout(() => {
    if (!drag && !roaming) roam({ bursts: 3, fast: true });
  }, 650);
}

async function monologue() {
  if (!settings.autoTalk) return;
  const local = [
    "蜂蜜罐是不是又少了一点？才不是我。",
    "今天的天空很高，适合跑到很远的地方。",
    "角有点痒……大概是有人在想我。",
    "绘本翻到这里，总觉得下一页会有答案。",
    "Darling 忙起来的时候，表情还挺认真。",
    "鹤望兰不在也没关系，我的脚一样快。",
    "糖吃完了。要不要去找新的宝藏？",
    "如果下雪了，就把第一片雪留给我吧。"
  ];
  const result = await window.zeroTwoAPI.chat([
    { role: "user", content: "结合零二正在电脑桌面陪伴主人的场景，自言自语一句。" }
  ], "monologue");
  const generated = result.ok ? String(result.message || "").trim() : "";
  const isMeaningful = generated.length >= 3 && /[\p{L}\p{N}]/u.test(generated);
  const line = isMeaningful ? generated : local[Math.floor(Math.random() * local.length)];
  speak(line, speechDuration(line), 0);
}

function scheduleLife() {
  setTimeout(() => {
    if (!drag && !roaming && performance.now() > busyUntil) {
      const roll = Math.random();
      if (roll < LIFE_DASH_CHANCE) {
        wildDash();
      } else if (roll < LIFE_MOVE_CHANCE) {
        roam({
          bursts: Math.random() < 0.42 ? 2 : 1,
          fast: Math.random() < 0.24
        });
      } else {
        const choice = LIFE_ACTIONS[Math.floor(Math.random() * LIFE_ACTIONS.length)];
        activity(choice);
      }
    }
    scheduleLife();
  }, LIFE_MIN_DELAY + Math.random() * LIFE_DELAY_RANGE);
}

function scheduleTalk() {
  const mins = Math.max(1, Number(settings.autoTalkMinutes) || 5);
  setTimeout(async () => {
    await monologue();
    scheduleTalk();
  }, mins * 60000 * (0.75 + Math.random() * 0.5));
}

pet.addEventListener("dblclick", () => window.zeroTwoAPI.showChat());
pet.addEventListener("contextmenu", (event) => {
  event.preventDefault();
  const choices = ["honey", "kiss", "tongue", "dance", "battle", "read", "heart"];
  activity(choices[Math.floor(Math.random() * choices.length)]);
});

pet.addEventListener("pointerdown", async (event) => {
  if (event.button !== 0 || event.isPrimary === false || drag) return;
  event.preventDefault();
  const token = { id: event.pointerId, requestId: `drag-${dragSession}-${++dragSequence}`, moved: false, direction: null };
  drag = token;
  try {
    // Capture before awaiting IPC, including releases outside a moved window.
    pet.setPointerCapture(event.pointerId);
    roamGeneration += 1;
    roaming = false;
    cursorPlaying = false;
    mood.textContent = "";
    pet.classList.remove("rush", "cursor-play");
    pet.classList.add("dragging");
    const info = await window.zeroTwoAPI.beginPetDrag(token.requestId);
    if (drag !== token) {
      window.zeroTwoAPI.endPetDrag(token.requestId);
      return;
    }
    if (info?.requestId !== token.requestId) releaseDrag();
  } catch {
    if (drag === token) releaseDrag();
    else window.zeroTwoAPI.endPetDrag(token.requestId);
  }
});
pet.addEventListener("pointermove", (event) => {
  if (drag && event.pointerId === drag.id) window.zeroTwoAPI.dragPet(drag.requestId);
});
window.zeroTwoAPI.onDragMotion(({ requestId, direction, moved }) => {
  if (!drag || drag.requestId !== requestId) return;
  drag.moved = drag.moved || moved;
  if (direction && direction !== drag.direction) {
    drag.direction = direction;
    const runState = direction === "right" ? "runRight" : "runLeft";
    if (current !== runState) setState(runState, 0, { restart: true, cancelTimer: true });
  }
  if (moved && performance.now() - lastSpark > 145) {
    emitParticles(["·", "♥"], 1);
    lastSpark = performance.now();
  }
});
function releaseDrag() {
  if (!drag) return;
  const token = drag;
  drag = null;
  window.zeroTwoAPI.endPetDrag(token.requestId);
  try {
    if (pet.hasPointerCapture(token.id)) pet.releasePointerCapture(token.id);
  } catch { /* the native host may have already released the pointer */ }
  pet.classList.remove("dragging");
  if (token.moved) {
    emitParticles(["✦", "♥"], 5);
    setState("victory", 1200, { restart: true });
  } else {
    setState("idle", 0, { restart: true, cancelTimer: true });
  }
}
function releaseMatchingPointer(event) {
  if (drag && event.pointerId === drag.id) releaseDrag();
}
pet.addEventListener("pointerup", releaseMatchingPointer);
pet.addEventListener("pointercancel", releaseMatchingPointer);
pet.addEventListener("lostpointercapture", (event) => {
  if (drag?.id === event.pointerId && !pet.hasPointerCapture(event.pointerId)) releaseDrag();
});
window.addEventListener("mouseup", (event) => { if (event.button === 0) releaseDrag(); });
window.zeroTwoAPI.onDragReleased(({ requestId, moved }) => {
  if (drag?.requestId !== requestId) return;
  drag.moved ||= moved;
  releaseDrag();
});

window.zeroTwoAPI.onCursor(({ x, y, bounds }) => {
  if (drag || roaming || performance.now() < busyUntil) return;
  const distance = Math.hypot(x - (bounds.x + bounds.width / 2), y - (bounds.y + 145));
  const near = distance < 135;
  if (near && !cursorPlaying && current === "idle") {
    cursorPlaying = true;
    setState(Math.random() < 0.48 ? "hug" : "tongue", 0, { restart: true });
    pet.classList.add("cursor-play");
    mood.textContent = "♥";
  } else if (!near && cursorPlaying) {
    cursorPlaying = false;
    pet.classList.remove("cursor-play");
    mood.textContent = "";
    setState("idle", 0, { restart: true });
  }
  if (near && performance.now() - lastSpark > 900) {
    emitParticles(["♥", "✦"], 2);
    lastSpark = performance.now();
  }
});

window.zeroTwoAPI.onPetMessage(({ text, emotion }) => {
  // Trigger the matching pose first: activity() contains a short canned line.
  // The actual AI reply is then rendered at a higher priority so the canned
  // line (or an overlapping autonomous monologue) cannot replace it.
  if (emotion) activity(emotion);
  if (text) speak(text, speechDuration(text), 3);
});
window.zeroTwoAPI.onSettingsChanged((next) => { settings = next; });

(async () => {
  settings = await window.zeroTwoAPI.getSettings();
  scheduleLife();
  scheduleTalk();
  setTimeout(() => {
    setState("salute", 4200, { restart: true });
    speak("Code:002 报到。今天也一起走吧，Darling。 ");
  }, 900);
})();
