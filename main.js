/* main.js — 桌面版主进程
   和网页版共用同一套 index.html / js，只是把画布装进一个真正的窗口里，
   另外多给一个网页版做不到的能力：主进程直接下载封面存到本地。 */
"use strict";

const { app, BrowserWindow, Menu, ipcMain, shell } = require("electron");
const fs = require("fs");
const path = require("path");
const http = require("http");
const { pathToFileURL, fileURLToPath } = require("url");

const APP_ROOT = __dirname;
const { localizeCovers } = require(path.join(APP_ROOT, "tools", "cover.js"));

let win = null;

function coverDir() {
  return path.join(app.getPath("userData"), "covers");
}

/* ── 本地接收服务：浏览器扩展把采集到的队列推到这里 ──────────────
   只监听 127.0.0.1，不对外网暴露；收到的东西只落在本机队列文件里，
   再交给页面自己的「待导入」收件箱。 */
const SVC_HOST = "127.0.0.1";
const SVC_PORT = 8124;

let svcServer = null;
let svcOk = false;
let svcError = "";
/* 最近一次真收到扩展推送的时间：界面靠它判断"扩展是不是真的连上了"，
   端口开着但没人推 ≠ 已连接 */
let svcLastPush = 0;
let svcLastCount = 0;
/* key → 条目，key 由 platform:id 拼出来，重复推不会变多 */
const svcQueue = new Map();
let svcLoaded = false;

function queueFile() {
  return path.join(app.getPath("userData"), "queue.json");
}

function loadQueue() {
  if (svcLoaded) return;
  svcLoaded = true;
  try {
    const raw = fs.readFileSync(queueFile(), "utf8").replace(/^\uFEFF/, "");
    const arr = JSON.parse(raw);
    if (Array.isArray(arr)) {
      arr.forEach((it) => {
        if (!it || !it.__k) return;
        svcQueue.set(it.__k, it);
        if (it.at && it.at > svcLastPush) svcLastPush = it.at;
      });
    }
  } catch (err) {
    /* 第一次跑没有这个文件，正常 */
  }
}

function saveQueue() {
  try {
    const file = queueFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(Array.from(svcQueue.values())));
  } catch (err) {
    /* 写不进去也不影响页面里已经收到的那些 */
  }
}

function svcStatus() {
  return {
    ok: svcOk,
    host: SVC_HOST,
    port: SVC_PORT,
    queue: svcQueue.size,
    error: svcError,
    lastPush: svcLastPush,
    lastCount: svcLastCount,
  };
}

/* 新条目交给页面；页面合并进收件箱后不必回执，队列那份留着当账本 */
function deliverToPage(items) {
  if (!items.length) return;
  if (!win || win.webContents.isDestroyed()) return;
  win.webContents.send("fc:svc-queue", items);
}

function deliverPending() {
  const pending = Array.from(svcQueue.values()).filter((it) => !it.__sent);
  if (!pending.length) return;
  pending.forEach((it) => {
    it.__sent = true;
  });
  saveQueue();
  deliverToPage(pending);
}

function mergeQueue(rawItems) {
  const fresh = [];
  rawItems.forEach((it) => {
    if (!it || (!it.id && !it.url)) return;
    const key = (it.platform || "douyin") + ":" + (it.id || it.url);
    const old = svcQueue.get(key);
    if (old) {
      ["title", "author", "cover", "url"].forEach((f) => {
        if (!old[f] && it[f]) old[f] = it[f];
      });
      if (!old.duration && it.duration) old.duration = it.duration;
      if ((!old.tags || !old.tags.length) && it.tags && it.tags.length) old.tags = it.tags;
      return;
    }
    const item = Object.assign({}, it, { __k: key, __sent: false });
    svcQueue.set(key, item);
    fresh.push(item);
  });
  if (fresh.length) saveQueue();
  return fresh;
}

function readBody(req, cb) {
  let size = 0;
  const chunks = [];
  req.on("data", (c) => {
    size += c.length;
    if (size > 4 * 1024 * 1024) {
      req.destroy();
      cb(new Error("请求体太大"));
      return;
    }
    chunks.push(c);
  });
  req.on("end", () => {
    cb(null, Buffer.concat(chunks).toString("utf8"));
  });
  req.on("error", (err) => cb(err));
}

function svcHandler(req, res) {
  const head = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Cache-Control": "no-store",
  };
  const json = (code, obj) => {
    res.writeHead(code, Object.assign({ "Content-Type": "application/json; charset=utf-8" }, head));
    res.end(JSON.stringify(obj));
  };

  if (req.method === "OPTIONS") {
    res.writeHead(204, head);
    res.end();
    return;
  }

  const pathname = (req.url || "/").split("?")[0];

  if (req.method === "GET" && (pathname === "/fc/health" || pathname === "/")) {
    json(200, { ok: true, app: "收藏夹灵感画布", port: SVC_PORT, queue: svcQueue.size });
    return;
  }

  if (req.method === "POST" && pathname === "/fc/queue") {
    readBody(req, (err, text) => {
      if (err) {
        json(400, { ok: false, error: String(err.message || err) });
        return;
      }
      let data = null;
      try {
        data = JSON.parse(text || "{}");
      } catch (e) {
        json(400, { ok: false, error: "不是合法 JSON" });
        return;
      }
      const items = Array.isArray(data) ? data : data && data.items;
      if (!Array.isArray(items)) {
        json(400, { ok: false, error: "缺 items 数组" });
        return;
      }
      const fresh = mergeQueue(items);
      if (items.length) {
        svcLastPush = Date.now();
        svcLastCount = items.length;
      }
      if (fresh.length) {
        fresh.forEach((it) => {
          it.__sent = true;
        });
        saveQueue();
        deliverToPage(fresh);
      }
      json(200, { ok: true, added: fresh.length, queue: svcQueue.size });
    });
    return;
  }

  json(404, { ok: false, error: "不认识的地址" });
}

function startService() {
  loadQueue();
  return new Promise((resolve) => {
    if (svcServer) {
      resolve(svcStatus());
      return;
    }
    const server = http.createServer(svcHandler);
    server.on("error", (err) => {
      svcOk = false;
      svcError =
        err && err.code === "EADDRINUSE"
          ? "端口 " + SVC_PORT + " 被别的程序占了"
          : String((err && err.message) || err);
      svcServer = null;
      resolve(svcStatus());
    });
    server.listen(SVC_PORT, SVC_HOST, () => {
      svcServer = server;
      svcOk = true;
      svcError = "";
      resolve(svcStatus());
    });
  });
}

function stopService() {
  return new Promise((resolve) => {
    const server = svcServer;
    svcServer = null;
    svcOk = false;
    if (!server) {
      resolve();
      return;
    }
    try {
      if (typeof server.closeAllConnections === "function") server.closeAllConnections();
      server.close(() => resolve());
    } catch (err) {
      resolve();
    }
  });
}

function createWindow() {
  win = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 1024,
    minHeight: 640,
    backgroundColor: "#F3EDE2",
    title: "收藏夹灵感画布",
    show: false,
    autoHideMenuBar: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      /* preload 里要读随包的 seed/board.json，沙箱模式下没有 fs */
      sandbox: false,
      spellcheck: false,
    },
  });

  win.once("ready-to-show", () => win.show());
  win.loadFile(path.join(APP_ROOT, "index.html"));

  /* 页面起来后把还没交出去的旧队列补推一次 */
  win.webContents.on("did-finish-load", () => {
    setTimeout(deliverPending, 600);
  });

  /* 抖音链接一律丢给系统浏览器，别在应用里开新窗口 */
  const openOutside = (url) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
  };
  win.webContents.setWindowOpenHandler(({ url }) => {
    openOutside(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e, url) => {
    if (!url.startsWith("file://")) {
      e.preventDefault();
      openOutside(url);
    }
  });

  win.on("closed", () => {
    win = null;
  });

  /* 自检用：FC_SMOKE=1 npm start 会在页面加载完打印诊断信息后自动退出 */
  if (process.env.FC_SMOKE) {
    win.webContents.on("console-message", (e, level, message) => {
      if (level >= 2) console.log("[renderer] " + message);
    });
    win.webContents.on("did-finish-load", () => {
      setTimeout(async () => {
        const info = await win.webContents
          .executeJavaScript(
            "(function(){" +
              "var el=document.querySelector('.card');" +
              "if(el){el.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:200,clientY:200}));}" +
              "var fb=document.querySelector('#floatBar');" +
              "var st=document.querySelector('#stats');" +
              "return JSON.stringify({cards:document.querySelectorAll('.card').length," +
              "local:st?st.textContent:'',float:fb?fb.innerText:''," +
              "desktop:!!window.FCDesktop,seed:!!window.FCSeed});" +
              "})()"
          )
          .catch((err) => "probe failed: " + err.message);
        console.log("SMOKE " + info);
        app.quit();
      }, 7000);
    });
  }
}

/* 粘贴链接只保存链接本身，不联网补标题/封面，主进程不做任何抓取 */

/* ── 主进程下载封面：浏览器做不到的跨域请求，这里没有限制 ── */
ipcMain.handle("fc:localize-covers", async (event, payload) => {
  const cards = Array.isArray(payload) ? payload : [];
  if (!cards.length) return { ok: true, done: 0, skipped: 0, failed: [], files: [] };
  const dir = coverDir();
  try {
    const result = await localizeCovers(cards, {
      dir: dir,
      assetPrefix: "",
      concurrency: 4,
      gapMs: 120,
    });
    /* 下载完的 cover 变成了 /文件名，翻译成 file:// 地址还给页面 */
    const files = cards
      .filter((c) => c.cover && !/^https?:/i.test(String(c.cover)))
      .map((c) => ({
        id: c.id,
        ratio: c.ratio,
        file: pathToFileURL(path.join(dir, path.basename(String(c.cover)))).href,
      }));
    return {
      ok: true,
      done: result.done,
      skipped: result.skipped,
      failed: result.failed,
      files: files,
    };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});

ipcMain.handle("fc:open-cover-folder", async () => {
  const dir = coverDir();
  await shell.openPath(dir);
  return dir;
});

/* 状态条：端口活着没有、队列里现在几条 */
ipcMain.handle("fc:svc-status", async () => svcStatus());

ipcMain.handle("fc:svc-restart", async () => {
  await stopService();
  const st = await startService();
  if (st.ok) setTimeout(deliverPending, 400);
  return st;
});

/* 右键卡片 → 打开文件所在位置 */
ipcMain.handle("fc:reveal-file", async (event, fileUrl) => {
  try {
    const p = String(fileUrl || "").startsWith("file:")
      ? fileURLToPath(String(fileUrl))
      : String(fileUrl || "");
    if (!p || !fs.existsSync(p)) return { ok: false, error: "文件不在了" };
    shell.showItemInFolder(p);
    return { ok: true, path: p };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});

function sendMenuAction(js) {
  if (win) win.webContents.executeJavaScript(js).catch(() => {});
}

function buildMenu() {
  const template = [
    {
      label: "文件",
      submenu: [
        {
          label: "立即整理封面",
          accelerator: "CmdOrCtrl+Shift+S",
          click: () => sendMenuAction("window.__FC_SAVE_COVERS__ && window.__FC_SAVE_COVERS__()"),
        },
        {
          label: "打开封面文件夹",
          click: () => shell.openPath(coverDir()),
        },
        { type: "separator" },
        {
          label: "导出画板 JSON",
          accelerator: "CmdOrCtrl+S",
          click: () => sendMenuAction("document.querySelector('#jsonExport').click()"),
        },
        { type: "separator" },
        { role: "quit", label: "退出" },
      ],
    },
    {
      label: "编辑",
      submenu: [
        { role: "undo", label: "撤销" },
        { role: "redo", label: "重做" },
        { type: "separator" },
        { role: "cut", label: "剪切" },
        { role: "copy", label: "复制" },
        { role: "paste", label: "粘贴" },
        { role: "selectAll", label: "全选" },
      ],
    },
    {
      label: "视图",
      submenu: [
        { role: "reload", label: "刷新" },
        { role: "toggleDevTools", label: "开发者工具" },
        { type: "separator" },
        { role: "resetZoom", label: "实际大小" },
        { role: "zoomIn", label: "放大" },
        { role: "zoomOut", label: "缩小" },
        { type: "separator" },
        { role: "togglefullscreen", label: "全屏" },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

app.whenReady().then(() => {
  buildMenu();
  startService().then(() => createWindow());

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("before-quit", () => {
  stopService();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
