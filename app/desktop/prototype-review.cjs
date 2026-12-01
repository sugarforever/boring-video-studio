// THROWAWAY: sandboxed preview only. Does not connect to the real agent backend.
const { app, BrowserWindow } = require("electron");
const { join } = require("node:path");
const { tmpdir } = require("node:os");
app.setName("Boring Video · Review prototype");
app.setPath("userData", join(tmpdir(), "boring-video-review-prototype-browser"));
app.whenReady().then(async () => {
  const window = new BrowserWindow({ width: 1440, height: 980, minWidth: 1000, minHeight: 760, title: "Boring Video · Review prototype", webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true } });
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event, url) => { if (new URL(url).origin !== new URL(process.argv[2]).origin) event.preventDefault(); });
  await window.loadURL(process.argv[2]);
});
app.on("window-all-closed", () => app.quit());
