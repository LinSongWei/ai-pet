const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.resolve(__dirname, "..");
const chatSource = fs.readFileSync(path.join(root, "src", "chat.js"), "utf8");
const petSource = fs.readFileSync(path.join(root, "src", "pet.js"), "utf8");

const detector = chatSource.match(/function detectEmotion\(text\) \{[\s\S]*?\n\}/);
assert(detector, "detectEmotion() was not found");
const sandbox = {};
vm.runInNewContext(`${detector[0]}; result = detectEmotion("这么想要我的拥抱？来吧，靠近些。");`, sandbox);
assert.strictEqual(sandbox.result, "hug", "the reproduction text should trigger the hug pose");

const handler = petSource.match(/window\.zeroTwoAPI\.onPetMessage\([\s\S]*?\n\}\);/);
assert(handler, "pet message handler was not found");
const actionIndex = handler[0].indexOf("activity(emotion)");
const replyIndex = handler[0].indexOf("speak(text, speechDuration(text), 3)");
assert(actionIndex >= 0 && replyIndex > actionIndex, "the AI reply must be shown after the action's canned line");

assert(
  petSource.includes("priority < bubblePriority"),
  "lower-priority autonomous speech must not overwrite a visible chat reply"
);

console.log("Chat-to-pet speech synchronization tests passed.");
