const { contextBridge, ipcRenderer: ipc } = require("electron");

// One channel in each direction. The island only draws state and reports
// clicks on its own widgets; it can't run commands or approve actions.
contextBridge.exposeInMainWorld("island", {
  on: (fn) => ipc.on("island:update", (_, data) => fn(data)),
  action: (data) => ipc.send("island:action", data),
});
