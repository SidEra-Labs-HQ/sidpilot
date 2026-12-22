// Draws the action cue. Nothing is exposed to the page.
const { ipcRenderer } = require("electron");
ipcRenderer.on("cue", (_, { pointer }) => {
  const frame = document.createElement("div");
  frame.className = "frame";
  const parts = [frame];
  if (pointer) {
    const dot = document.createElement("div");
    dot.className = "pointer";
    dot.style.left = pointer.x + "px";
    dot.style.top = pointer.y + "px";
    parts.push(dot);
  }
  document.body.replaceChildren(...parts);
});
