/* preload.js — 桌面版往页面里加的桥
   只暴露两样东西：本地封面下载（主进程做，不受跨域限制）和可选的种子画板。 */
"use strict";

const fs = require("fs");
const path = require("path");
const { contextBridge, ipcRenderer } = require("electron");

let seed = null;
try {
  const seedPath = path.join(__dirname, "seed", "board.json");
  if (fs.existsSync(seedPath)) {
    seed = JSON.parse(fs.readFileSync(seedPath, "utf8").replace(/^\uFEFF/, ""));
  }
} catch (err) {
  seed = null;
}

contextBridge.exposeInMainWorld("FCDesktop", {
  platform: "electron",
  /* 交一批卡片给主进程下载封面，返回 { done, skipped, failed, files } */
  localizeCovers: (cards) => ipcRenderer.invoke("fc:localize-covers", cards),
  openCoverFolder: () => ipcRenderer.invoke("fc:open-cover-folder"),
  /* 在资源管理器里选中这张封面文件 */
  revealFile: (fileUrl) => ipcRenderer.invoke("fc:reveal-file", fileUrl),
  /* 本地接收服务：扩展推过来的队列靠这条通道进页面 */
  serviceStatus: () => ipcRenderer.invoke("fc:svc-status"),
  restartService: () => ipcRenderer.invoke("fc:svc-restart"),
  onServiceQueue: (cb) => {
    ipcRenderer.on("fc:svc-queue", (event, items) => {
      try {
        cb(items);
      } catch (err) {
        /* 页面自己处理异常，别把主进程带崩 */
      }
    });
  },
});

if (seed) {
  contextBridge.exposeInMainWorld("FCSeed", seed);
}
