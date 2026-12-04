const pet = document.getElementById("pet");
const bubble = document.getElementById("bubble");
const prop = document.getElementById("prop");
const mood = document.getElementById("mood");
const effects = document.getElementById("effects");

const CELL_W = 192;
const CELL_H = 208;
const sequence = (...frames) => frames;
const states = {
  idle: {
    row: 0,
    fps: 8,
    sequence: sequence(0, 0, 0, 1, 2, 3, 4, 5, 0, 0, 6, 0)
  },
  runRight: { row: 1, fps: 13, frames: 8 },
  runLeft: { row: 2, fps: 13, frames: 8 },
  wave: { row: 3, fps: 7, frames: 4 },
  jump: { row: 4, fps: 9, sequence: sequence(0, 1, 2, 3, 4, 3, 2, 1) },
  sad: { row: 5, fps: 6, frames: 8 },
  wait: { row: 6, fps: 4, frames: 6 },
  work: { row: 7, fps: 6, frames: 6 },
  readLegacy: { row: 8, fps: 4, frames: 6 },
  dango: { row: 11, fps: 5.5, frames: 8 },
  novel: { row: 12, fps: 3.5, frames: 8 },
  dance: { row: 13, fps: 8.5, frames: 8 },
  blush: { row: 14, fps: 5, sequence: sequence(0, 1, 0, 1, 2, 1) },
  pout: { row: 14, fps: 6, sequence: sequence(3, 4, 3, 4, 3) },
  beg: { row: 14, fps: 5, sequence: sequence(5, 6, 5, 6, 2, 6) },
  cuddle: { row: 14, fps: 5.5, sequence: sequence(6, 1, 6, 1) },
  happy: { row: 14, fps: 7, sequence: sequence(5, 6, 2, 6, 2) },
  mischief: { row: 14, fps: 7, sequence: sequence(7, 2, 7, 2) }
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
let cuddleActive = false;
let lastHeart = 0;
let lastDust = 0;

// Main owns the permanent sprite hit region. Report only dynamic bubble
// geometry so a renderer delay never makes the character unclickable.
let hitRegionFrame = null;
function updateHitRegions() {
  if (hitRegionFrame !== null) return;
  hitRegionFrame = requestAnimationFrame(() => {
    hitRegionFrame = null;
    const rectangles = [bubble].filter(node => !node.classList.contains("hidden")).map(node => {
      const { x, y, width, height } = node.getBoundingClientRect();
      return { x, y, width, height };
    });
    window.raidenAPI.setHitRegions(rectangles);
  });
}
new ResizeObserver(updateHitRegions).observe(bubble);
new MutationObserver(updateHitRegions).observe(bubble, { attributes: true, attributeFilter: ["class"] });
window.addEventListener("resize", updateHitRegions);
updateHitRegions();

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
    const frames = state.sequence || Array.from({ length: state.frames }, (_, index) => index);
    frame = (frame + 1) % frames.length;
    const column = frames[frame];
    pet.style.backgroundPosition = `${-column * CELL_W}px ${-state.row * CELL_H}px`;
    lastFrame = now;
  }
  requestAnimationFrame(animate);
}
requestAnimationFrame(animate);

function speak(text, duration = 6500) {
  clearTimeout(bubbleTimer);
  bubble.textContent = text;
  bubble.classList.remove("hidden");
  bubbleTimer = setTimeout(() => bubble.classList.add("hidden"), duration);
}

function showProp(symbol, duration = 3500) {
  prop.textContent = symbol;
  prop.classList.remove("hidden");
  setTimeout(() => prop.classList.add("hidden"), duration);
}

function emitParticles(symbols = ["✦"], count = 7, color = "#d8b4ff") {
  for (let index = 0; index < count; index += 1) {
    const particle = document.createElement("i");
    particle.textContent = symbols[index % symbols.length];
    particle.style.setProperty("--x", `${54 + Math.random() * 95}px`);
    particle.style.setProperty("--y", `${88 + Math.random() * 92}px`);
    particle.style.setProperty("--dx", `${-34 + Math.random() * 68}px`);
    particle.style.setProperty("--delay", `${Math.random() * 0.45}s`);
    particle.style.setProperty("--color", color);
    effects.appendChild(particle);
    setTimeout(() => particle.remove(), 1800);
  }
}

function setMood(symbol, duration) {
  mood.textContent = symbol;
  setTimeout(() => {
    if (!cuddleActive) mood.textContent = "";
  }, duration);
}

function activity(type) {
  if (drag || roaming) return;
  const actions = {
    dango() {
      setState("dango", 9000, { restart: true });
      emitParticles(["✦", "♡"], 8, "#f3a6c8");
      speak("三彩团子……只吃这一串，应该不算贪心。");
    },
    novel() {
      setState("novel", 11500, { restart: true });
      emitParticles(["✧", "♪"], 5);
      speak("这一章正精彩。你若好奇，我可以读给你听。");
    },
    dance() {
      setState("dance", 8200, { restart: true });
      emitParticles(["✦", "♪", "♡"], 12);
      speak("既然无人看见……稍微跳一会儿也无妨。");
    },
    cute() {
      setState("beg", 6500, { restart: true });
      setMood("♡", 6500);
      emitParticles(["♡", "✦"], 9, "#f5a8d4");
      speak("再靠近一点。我、我只是想看看你在做什么。");
    },
    blush() {
      setState("blush", 6000, { restart: true });
      setMood("///", 6000);
      emitParticles(["♡"], 7, "#ff9fc9");
      speak("别一直盯着我看……会让人分心的。");
    },
    angry() {
      setState("pout", 6000, { restart: true });
      setMood("💢", 6000);
      speak("哼。惩罚你……陪我吃一串团子。");
    },
    happy() {
      setState("happy", 6000, { restart: true });
      setMood("♪", 6000);
      emitParticles(["✦", "♪"], 10);
      speak("今日心情很好。允许你摸摸头。");
    },
    prank() {
      setState("mischief", 2200, { restart: true });
      setMood("⚡", 2200);
      speak("抓得到我，就给你一个奖励。", 4200);
      setTimeout(() => roam({ bursts: 3, fast: true }), 900);
    }
  };
  (actions[type] || actions.cute)();
}

function moveSegment(start, target, duration, generation) {
  return new Promise((resolve) => {
    const began = performance.now();
    function step(now) {
      if (generation !== roamGeneration || drag) {
        resolve(false);
        return;
      }
      const t = Math.min(1, (now - began) / duration);
      const smooth = t * t * (3 - 2 * t);
      window.raidenAPI.movePet(
        start.x + (target.x - start.x) * smooth,
        start.y + (target.y - start.y) * smooth
      );
      if (now - lastDust > 150) {
        emitParticles(["·"], 1, "rgba(183,141,226,.7)");
        lastDust = now;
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

  for (let index = 0; index < bursts; index += 1) {
    const info = await window.raidenAPI.getDesktop();
    if (!info?.petBounds || generation !== roamGeneration) break;
    const area = info.workArea;
    const start = info.petBounds;
    const target = {
      x: area.x + 20 + Math.random() * Math.max(20, area.width - start.width - 40),
      y: area.y + area.height - start.height - 10 - Math.random() * 105
    };
    const right = target.x > start.x;
    setState(right ? "runRight" : "runLeft", 0, { restart: true });
    pet.classList.toggle("zoomies", fast);
    const distance = Math.hypot(target.x - start.x, target.y - start.y);
    const duration = fast
      ? Math.min(3600, Math.max(900, distance * 2.2))
      : Math.min(7000, Math.max(1800, distance * 4.2));
    const completed = await moveSegment(start, target, duration, generation);
    if (!completed) break;
  }

  if (generation === roamGeneration) {
    roaming = false;
    busyUntil = 0;
    pet.classList.remove("zoomies");
    setState(fast ? "mischief" : "idle", fast ? 1300 : 0, { restart: true });
  }
}

async function monologue() {
  if (!settings.autoTalk) return;
  const local = [
    "工作固然重要，也要记得伸伸懒腰。",
    "唔……团子牛奶，应该也算甜点吧？",
    "你认真工作的样子，我有好好看着。",
    "这一页的故事，似乎比永恒更难懂。",
    "再忙一会儿，就陪我休息一下吧。"
  ];
  const result = await window.raidenAPI.chat([
    {
      role: "user",
      content: "结合桌宠正在陪伴主人工作的场景，自言自语一句。可以提到团子、小说、天气、工作或心情。"
    }
  ], "monologue");
  speak(result.ok ? result.message : local[Math.floor(Math.random() * local.length)]);
}

function scheduleLife() {
  const choices = [
    "dango", "novel", "dance", "cute", "blush", "happy", "angry",
    "roam", "roam", "prank"
  ];
  const delay = 14000 + Math.random() * 22000;
  setTimeout(() => {
    if (!drag && !roaming && performance.now() > busyUntil) {
      const choice = choices[Math.floor(Math.random() * choices.length)];
      if (choice === "roam") roam({ bursts: Math.random() < 0.35 ? 2 : 1 });
      else activity(choice);
    }
    scheduleLife();
  }, delay);
}

function scheduleTalk() {
  const mins = Math.max(1, Number(settings.autoTalkMinutes) || 5);
  setTimeout(async () => {
    await monologue();
    scheduleTalk();
  }, mins * 60000 * (0.75 + Math.random() * 0.5));
}

pet.addEventListener("dblclick", () => window.raidenAPI.showChat());
pet.addEventListener("contextmenu", (event) => {
  event.preventDefault();
  const choices = ["dango", "novel", "dance", "cute", "blush"];
  activity(choices[Math.floor(Math.random() * choices.length)]);
});

pet.addEventListener("pointerdown", async (event) => {
  if (event.button !== 0 || drag) return;
  event.preventDefault();
  roamGeneration += 1;
  roaming = false;
  stateGeneration += 1;
  busyUntil = 0;
  cuddleActive = false;
  pet.classList.remove("zoomies", "mouse-cuddle");
  mood.textContent = "";
  const token = { pointerId: event.pointerId, requestId: "drag-" + (++dragSequence), moved: false, direction: null };
  drag = token;
  try {
    // Capture before IPC, otherwise a quick release can leave a stale drag
    // that starts after the user's mouse button is already up.
    pet.setPointerCapture(event.pointerId);
    pet.classList.add("dragging");
    const reply = await window.raidenAPI.beginPetDrag(token.requestId);
    if (drag !== token) return window.raidenAPI.endPetDrag(token.requestId);
    if (!reply || reply.requestId !== token.requestId) releaseDrag();
  } catch {
    if (drag === token) releaseDrag();
    else window.raidenAPI.endPetDrag(token.requestId);
  }
});

pet.addEventListener("pointermove", ({ pointerId }) => {
  if (drag && pointerId === drag.pointerId) window.raidenAPI.dragPet(drag.requestId);
});

window.raidenAPI.onDragMotion(({ requestId, direction, moved }) => {
  if (!drag || requestId !== drag.requestId) return;
  drag.moved = drag.moved || moved;
  if (direction && direction !== drag.direction) {
    drag.direction = direction;
    const runState = direction === "right" ? "runRight" : "runLeft";
    if (current !== runState) setState(runState, 0, { restart: true, cancelTimer: true });
  }
  if (moved) {
    if (performance.now() - lastDust > 130) {
      emitParticles(["·", "✦"], 1);
      lastDust = performance.now();
    }
  }
});

function releaseDrag() {
  if (!drag) return;
  const token = drag;
  drag = null;
  window.raidenAPI.endPetDrag(token.requestId);
  try { if (pet.hasPointerCapture(token.pointerId)) pet.releasePointerCapture(token.pointerId); } catch {}
  pet.classList.remove("dragging");
  if (token.moved) {
    emitParticles(["✦"], 5);
    setState("jump", 950, { restart: true });
  } else {
    setState("idle", 0, { restart: true, cancelTimer: true });
  }
}
function releasePointerDrag(event) {
  if (drag && event.pointerId === drag.pointerId) releaseDrag();
}
pet.addEventListener("pointerup", releasePointerDrag);
pet.addEventListener("pointercancel", releasePointerDrag);
pet.addEventListener("lostpointercapture", event => {
  if (drag && event.pointerId === drag.pointerId && !pet.hasPointerCapture(event.pointerId)) releaseDrag();
});
window.addEventListener("mouseup", event => { if (event.button === 0) releaseDrag(); });
window.raidenAPI.onDragReleased(({ requestId, moved }) => {
  if (drag && requestId === drag.requestId) {
    drag.moved ||= moved;
    releaseDrag();
  }
});

window.raidenAPI.onCursor(({ x, y, bounds }) => {
  if (drag || roaming || performance.now() < busyUntil) return;
  const petCenterX = bounds.x + bounds.width / 2;
  const petFaceY = bounds.y + 145;
  const distance = Math.hypot(x - petCenterX, y - petFaceY);
  const near = distance < 145;

  if (near && current === "idle") {
    cuddleActive = true;
    setState("cuddle", 0, { restart: true });
    pet.classList.add("mouse-cuddle");
    mood.textContent = "♡";
  } else if (!near && cuddleActive) {
    cuddleActive = false;
    pet.classList.remove("mouse-cuddle");
    mood.textContent = "";
    setState("idle", 0, { restart: true });
  }

  if (near && performance.now() - lastHeart > 900) {
    emitParticles(["♡"], 2, "#ff9fc9");
    lastHeart = performance.now();
  }
});

window.raidenAPI.onPetMessage(({ text, emotion }) => {
  if (text) speak(text);
  if (emotion) activity(emotion);
});
window.raidenAPI.onSettingsChanged((next) => { settings = next; });

(async () => {
  settings = await window.raidenAPI.getSettings();
  scheduleLife();
  scheduleTalk();
  setTimeout(() => {
    if (drag || roaming) return;
    setState("wave", 3000, { restart: true });
    speak("早安。我会更活泼一点陪着你。");
  }, 1000);
})();
