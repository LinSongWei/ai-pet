const pet = document.getElementById("pet");
const petCanvas = document.getElementById("petCanvas");
const petContext = petCanvas.getContext("2d", { alpha: true });
const bubble = document.getElementById("bubble");
const mood = document.getElementById("mood");
const effects = document.getElementById("effects");

const CELL_W = 192;
const CELL_H = 208;
const seq = (...frames) => frames;
const idlePause = Array(30).fill(0);
const LIFE_MIN_DELAY = 12000;
const LIFE_DELAY_RANGE = 18000;
const LIFE_MOVE_CHANCE = 0.35;
const LIFE_DASH_CHANCE = 0.11;
const LIFE_ACTIONS = Object.freeze([
  "swatches", "measure", "sketch", "cut", "sew", "inspect",
  "tamoto", "tamotoSpin", "coffee", "taiyaki", "annoyed",
  "inspire", "stretch", "battle"
]);
const states = {
  idle: {
    row: 0,
    fps: 3.2,
    sequence: [
      ...idlePause, 1, 2, 1,
      ...idlePause.slice(0, 22), 0, 1, 0
    ]
  },
  runRight: { row: 1, fps: 13, frames: 8 },
  runLeft: { row: 2, fps: 13, frames: 8 },
  swatches: { row: 3, fps: 4, sequence: seq(0, 0, 1, 0) },
  measure: { row: 3, fps: 5, sequence: seq(1, 2, 1, 2) },
  sketch: { row: 3, fps: 5, sequence: seq(2, 3, 2, 3) },
  cut: { row: 3, fps: 6, sequence: seq(4, 5, 4, 5, 6) },
  sew: { row: 3, fps: 5, sequence: seq(5, 6, 5, 6, 7) },
  inspect: { row: 3, fps: 4, sequence: seq(6, 7, 6, 7) },
  tamotoSummon: { row: 4, fps: 6, sequence: seq(0, 1, 2, 1) },
  tamotoAssist: { row: 4, fps: 5, sequence: seq(1, 2, 3, 4, 5) },
  tamotoSpin: { row: 4, fps: 5.5, sequence: seq(1, 2, 3, 4, 5, 4, 3, 2) },
  battle: { row: 5, fps: 9, frames: 8 },
  coffee: { row: 6, fps: 3.5, sequence: seq(0, 0, 0, 5, 0) },
  taiyaki: { row: 6, fps: 4, sequence: seq(1, 1, 7, 1) },
  annoyed: { row: 6, fps: 5, sequence: seq(2, 2, 3, 2) },
  eject: { row: 6, fps: 6, sequence: seq(3, 3, 2, 3) },
  inspire: { row: 6, fps: 6, sequence: seq(4, 4, 5, 4) },
  proud: { row: 6, fps: 4, sequence: seq(5, 5, 7, 5) },
  stretch: { row: 6, fps: 4, sequence: seq(6, 6, 7, 6) },
  gentle: { row: 6, fps: 4, sequence: seq(7, 7, 5, 7) }
};

let current = "idle";
let frame = 0;
let lastFrame = 0;
let drag = null;
let dragSequence = 0;
let roaming = false;
let roamGeneration = 0;
let stateGeneration = 0;
let busyUntil = 0;
let settings = { autoTalk: true, autoTalkMinutes: 5 };
let bubbleTimer;
let fittingActive = false;
let lastSpark = 0;
let lastRunDust = 0;
let displayedFrame = "";
let pendingFrame = [0, 0];
let atlasReady = false;
let hitRegionUpdatePending = false;

function reportHitRegions() {
  if (hitRegionUpdatePending) return;
  hitRegionUpdatePending = true;
  requestAnimationFrame(() => {
    hitRegionUpdatePending = false;
    const rectangles = [pet, bubble].filter(node => !node.classList.contains("hidden"))
      .map(node => {
        const { x, y, width, height } = node.getBoundingClientRect();
        return { x, y, width, height };
      });
    window.chioriAPI.setHitRegions(rectangles);
  });
}
if (typeof ResizeObserver === "function") {
  const observer = new ResizeObserver(reportHitRegions);
  observer.observe(pet);
  observer.observe(bubble);
}
if (typeof MutationObserver === "function") {
  const observer = new MutationObserver(reportHitRegions);
  observer.observe(bubble, { attributes: true, attributeFilter: ["class"] });
}
window.addEventListener("resize", reportHitRegions);
reportHitRegions();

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
  petContext.clearRect(0, 0, CELL_W, CELL_H);
  petContext.drawImage(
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
      if (stateGeneration === generation && !drag && !roaming) {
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

function speak(text, duration = 6500) {
  clearTimeout(bubbleTimer);
  bubble.textContent = text;
  bubble.classList.remove("hidden");
  bubbleTimer = setTimeout(() => bubble.classList.add("hidden"), duration);
}

function emitParticles(symbols = ["✦"], count = 7, color = "#d99b32") {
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
  setTimeout(() => { if (!fittingActive) mood.textContent = ""; }, duration);
}

function activity(type) {
  if (drag || roaming) return;
  const actions = {
    swatches() {
      setState("swatches", 6500, { restart: true });
      emitParticles(["▧", "✦"], 6);
      speak("颜色没问题。纹理还差一点意思。");
    },
    measure() {
      setState("measure", 6500, { restart: true });
      setMood("📏", 5200);
      speak("站直，别动。尺寸错一毫米都很碍眼。");
    },
    sketch() {
      setState("sketch", 7600, { restart: true });
      emitParticles(["✎", "✦"], 7);
      speak("刚才那道光不错……先记下来再说。");
    },
    cut() {
      setState("cut", 7000, { restart: true });
      emitParticles(["✂", "·"], 8, "#b56b30");
      speak("剪刀够锋利，剩下的就看设计。");
    },
    sew() {
      setState("sew", 7600, { restart: true });
      emitParticles(["⌁", "✦"], 8);
      speak("针脚要藏好。真正好的工艺不需要大声炫耀。");
    },
    inspect() {
      setState("inspect", 6200, { restart: true });
      speak("嗯……这次有让人多看一眼的价值。");
    },
    tamoto() {
      setState("tamotoAssist", 8200, { restart: true });
      emitParticles(["✦", "✿"], 10);
      speak("袖，剪刀和铅笔。对，就现在。");
    },
    tamotoSpin() {
      setState("tamotoSpin", 7000, { restart: true });
      emitParticles(["✿", "✦"], 11);
      speak("看来袖很满意。那就不改了。");
    },
    battle() {
      setState("battle", 6200, { restart: true });
      emitParticles(["✦", "╱", "✿"], 12, "#e2a52b");
      speak("不懂规矩的客人，通常很快就会懂。");
    },
    coffee() {
      setState("coffee", 7200, { restart: true });
      setMood("☕", 5200);
      speak("黑咖啡。不加奶，也别放糖。");
    },
    taiyaki() {
      setState("taiyaki", 6800, { restart: true });
      speak("点心不错。做法比甜味更值得研究。");
    },
    annoyed() {
      setState("annoyed", 6000, { restart: true });
      setMood("…", 5000);
      speak("客套话省省吧。直接说你想要什么。");
    },
    inspire() {
      setState("inspire", 6500, { restart: true });
      emitParticles(["✦", "✎"], 9);
      speak("有了。别打扰我，这个灵感得立刻做出来。");
    },
    stretch() {
      setState("stretch", 5600, { restart: true });
      speak("坐太久了。你也起来活动一下。");
    }
  };
  (actions[type] || actions.inspect)();
}

function moveSegment(start, target, duration, generation) {
  return new Promise((resolve) => {
    const began = performance.now();
    function step(now) {
      if (generation !== roamGeneration || drag) return resolve(false);
      const t = Math.min(1, (now - began) / duration);
      const smooth = t * t * (3 - 2 * t);
      window.chioriAPI?.movePet?.(
        start.x + (target.x - start.x) * smooth,
        start.y + (target.y - start.y) * smooth
      );
      if (now - lastRunDust > 150) {
        emitParticles(["·"], 1, "rgba(193,139,68,.65)");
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
  stateGeneration += 1;
  busyUntil = Infinity;
  const generation = ++roamGeneration;
  for (let i = 0; i < bursts; i += 1) {
    const info = await window.chioriAPI.getDesktop();
    if (!info?.petBounds || generation !== roamGeneration) break;
    const area = info.workArea;
    const start = info.petBounds;
    const target = {
      x: area.x + 20 + Math.random() * Math.max(20, area.width - start.width - 40),
      y: area.y + area.height - start.height - 10 - Math.random() * 115
    };
    setState(target.x > start.x ? "runRight" : "runLeft", 0, { restart: true });
    pet.classList.toggle("rush", fast);
    const distance = Math.hypot(target.x - start.x, target.y - start.y);
    const duration = fast
      ? Math.min(3600, Math.max(900, distance * 2.2))
      : Math.min(7000, Math.max(1800, distance * 4.2));
    if (!await moveSegment(start, target, duration, generation)) break;
  }
  if (generation === roamGeneration) {
    roaming = false;
    busyUntil = 0;
    pet.classList.remove("rush");
    setState("idle", 0, { restart: true });
  }
}

function inspirationDash() {
  if (drag || roaming) return;
  setState("inspire", 900, { restart: true });
  emitParticles(["✦", "✎"], 5);
  speak("灵感换了个位置。跟得上的话，就来。", 4200);
  setTimeout(() => {
    if (!drag && !roaming) roam({ bursts: 3, fast: true });
  }, 650);
}

async function monologue() {
  if (!settings.autoTalk) return;
  const local = [
    "这块布的颜色，放在晨光下会更好看。",
    "袖，记一下：下次别让客人碰我的剪刀。",
    "与其担心结果，不如再画一张设计稿。",
    "咖啡凉了。算了，工作做完再换一杯。",
    "你坐得太久了。衣服都快被压出褶了。",
    "好设计不需要讨好所有人。你也一样。"
  ];
  const result = await window.chioriAPI.chat([
    { role: "user", content: "结合千织正在桌面工作间陪伴主人的场景，自言自语一句。" }
  ], "monologue");
  const generated = result.ok ? String(result.message || "").trim() : "";
  const isMeaningful = generated.length >= 3 && /[\p{L}\p{N}]/u.test(generated);
  speak(isMeaningful ? generated : local[Math.floor(Math.random() * local.length)]);
}

function scheduleLife() {
  setTimeout(() => {
    if (!drag && !roaming && performance.now() > busyUntil) {
      const roll = Math.random();
      if (roll < LIFE_DASH_CHANCE) {
        inspirationDash();
      } else if (roll < LIFE_MOVE_CHANCE) {
        roam({
          bursts: Math.random() < 0.4 ? 2 : 1,
          fast: Math.random() < 0.2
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

pet.addEventListener("dblclick", () => window.chioriAPI.showChat());
pet.addEventListener("contextmenu", (event) => {
  event.preventDefault();
  const choices = ["sketch", "cut", "tamoto", "coffee", "inspire", "battle"];
  activity(choices[Math.floor(Math.random() * choices.length)]);
});

pet.addEventListener("pointerdown", async (event) => {
  if (event.button !== 0 || drag) return;
  event.preventDefault();
  roamGeneration += 1;
  roaming = false;
  fittingActive = false;
  mood.textContent = "";
  pet.classList.remove("fitting");
  pet.classList.remove("rush");
  const token = { id: event.pointerId, requestId: `chiori-drag-${++dragSequence}`, moved: false, direction: null };
  drag = token;
  try {
    // Do not wait for IPC before capture; the window can move out from
    // underneath the pointer in the meantime, or the button can be released.
    pet.setPointerCapture(token.id);
    pet.classList.add("dragging");
    const info = await window.chioriAPI.beginPetDrag(token.requestId);
    if (drag !== token) {
      window.chioriAPI.endPetDrag(token.requestId);
      return;
    }
    if (!info || info.requestId !== token.requestId) releaseDrag();
  } catch {
    if (drag === token) releaseDrag();
    else window.chioriAPI.endPetDrag(token.requestId);
  }
});
pet.addEventListener("pointermove", (event) => {
  if (drag?.id === event.pointerId) window.chioriAPI.dragPet(drag.requestId);
});
window.chioriAPI.onDragMotion(({ direction, moved, requestId }) => {
  if (!drag || requestId !== drag.requestId) return;
  drag.moved = drag.moved || moved;
  if (direction && direction !== drag.direction) {
    drag.direction = direction;
    const runState = direction === "right" ? "runRight" : "runLeft";
    if (current !== runState) {
      setState(runState, 0, { restart: true, cancelTimer: true });
    }
  }
  if (moved && performance.now() - lastSpark > 150) {
    emitParticles(["·", "⌁"], 1);
    lastSpark = performance.now();
  }
});
function releaseDrag() {
  if (!drag) return;
  const token = drag;
  drag = null;
  window.chioriAPI.endPetDrag(token.requestId);
  try { if (pet.hasPointerCapture(token.id)) pet.releasePointerCapture(token.id); } catch { /* native capture already ended */ }
  pet.classList.remove("dragging");
  if (token.moved) {
    emitParticles(["✦"], 4);
    setState("proud", 1100, { restart: true });
  } else {
    setState("idle", 0, { restart: true, cancelTimer: true });
  }
}
function releaseMatchingPointer(event) {
  if (drag?.id === event.pointerId) releaseDrag();
}
pet.addEventListener("pointerup", releaseMatchingPointer);
pet.addEventListener("pointercancel", releaseMatchingPointer);
pet.addEventListener("lostpointercapture", (event) => {
  if (drag?.id === event.pointerId && !pet.hasPointerCapture(event.pointerId)) releaseDrag();
});
window.addEventListener("mouseup", (event) => {
  if (event.button === 0) releaseDrag();
});
window.chioriAPI.onDragReleased(({ requestId, moved }) => {
  if (!drag || requestId !== drag.requestId) return;
  drag.moved ||= moved;
  releaseDrag();
});

window.chioriAPI.onCursor(({ x, y, bounds }) => {
  if (!bounds || drag || roaming || performance.now() < busyUntil) return;
  const distance = Math.hypot(x - (bounds.x + bounds.width / 2), y - (bounds.y + 145));
  const near = distance < 140;
  if (near && current === "idle") {
    fittingActive = true;
    setState("measure", 0, { restart: true });
    pet.classList.add("fitting");
    mood.textContent = "✂";
  } else if (!near && fittingActive) {
    fittingActive = false;
    pet.classList.remove("fitting");
    mood.textContent = "";
    setState("idle", 0, { restart: true });
  }
  if (near && performance.now() - lastSpark > 1000) {
    emitParticles(["⌁", "✦"], 2);
    lastSpark = performance.now();
  }
});

window.chioriAPI.onPetMessage(({ text, emotion }) => {
  if (text) speak(text);
  if (emotion) activity(emotion);
});
window.chioriAPI.onSettingsChanged((next) => { settings = next; });

(async () => {
  settings = await window.chioriAPI.getSettings();
  scheduleLife();
  scheduleTalk();
  setTimeout(() => {
    if (drag || roaming) return;
    setState("tamotoSummon", 3800, { restart: true });
    speak("欢迎来到千织屋。别碰剪刀，有事直接说。");
  }, 900);
})();
