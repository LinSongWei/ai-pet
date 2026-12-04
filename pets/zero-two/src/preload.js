const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("zeroTwoAPI", {
  getSettings: () => ipcRenderer.invoke("settings:get"),
  saveSettings: (settings) => ipcRenderer.invoke("settings:save", settings),
  chat: (messages, purpose) => ipcRenderer.invoke("deepseek:chat", { messages, purpose }),
  movePet: (x, y) => ipcRenderer.send("pet:move", { x, y }),
  beginPetDrag: (requestId) => ipcRenderer.invoke("pet:drag-start", { requestId }),
  dragPet: (requestId) => ipcRenderer.send("pet:drag-move", { requestId }),
  endPetDrag: (requestId) => ipcRenderer.send("pet:drag-end", { requestId }),
  setHitRegions: (rectangles) => ipcRenderer.send("pet:hit-regions", rectangles),
  showChat: () => ipcRenderer.send("chat:show"),
  hideChat: () => ipcRenderer.send("chat:hide"),
  quit: () => ipcRenderer.send("app:quit"),
  getDesktop: () => ipcRenderer.invoke("desktop:info"),
  onCursor: (callback) => ipcRenderer.on("cursor:update", (_, data) => callback(data)),
  onDragMotion: (callback) => ipcRenderer.on("pet:drag-motion", (_, data) => callback(data)),
  onDragReleased: (callback) => ipcRenderer.on("pet:drag-released", (_, data) => callback(data)),
  onPetMessage: (callback) => ipcRenderer.on("pet:message", (_, data) => callback(data)),
  sendToPet: (message) => ipcRenderer.send("pet:message", message),
  onSettingsChanged: (callback) => ipcRenderer.on("settings:changed", (_, data) => callback(data))
});
