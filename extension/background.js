/* background.js — 队列落盘与投递确认
   条目以 platform:id 为键存进 chrome.storage.local，收到写入成功才回 ok（D-15）。
   对应条款：C-8 / D-14 / D-15 */

const KEY = "fc.items";
const DIAG = "fc.diag";
const PAUSE = "fc.paused";
const BRIDGE = "fc.bridge";
/* 桌面版（Electron）开着时会在本机开这个端口接队列；网页版没有它就静默失败 */
const SVC = "http://127.0.0.1:8124/fc/queue";
const PEND = "fc.pending";

function readAll() {
  return new Promise((resolve) => {
    chrome.storage.local.get(KEY, (o) => {
      resolve((o && o[KEY]) || {});
    });
  });
}

function writeAll(map) {
  return new Promise((resolve) => {
    chrome.storage.local.set({ [KEY]: map }, () => resolve(!chrome.runtime.lastError));
  });
}

/* D-14：只补空字段，不覆盖已有值 */
function mergeItem(cur, next) {
  const out = Object.assign({}, cur);
  ["title", "author", "cover", "url"].forEach((f) => {
    if (!out[f] && next[f]) out[f] = next[f];
  });
  if (!out.duration && next.duration) out.duration = next.duration;
  if ((!out.tags || !out.tags.length) && next.tags && next.tags.length) out.tags = next.tags;
  if (out.kind === "text" && next.kind === "media") out.kind = "media";
  if (!out.at) out.at = next.at || Date.now();
  return out;
}

/* 推给桌面版的本地接收服务。桌面版没开就当没这回事，数据仍在 storage 里 */
function postQueue(list) {
  if (!list || !list.length) return Promise.resolve(false);
  let timer = 0;
  try {
    const ctrl = new AbortController();
    timer = setTimeout(() => ctrl.abort(), 2500);
    return fetch(SVC, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items: list }),
      signal: ctrl.signal,
    })
      .then((res) => !!(res && res.ok))
      .catch(() => false)
      .then((ok) => {
        clearTimeout(timer);
        return ok;
      });
  } catch (err) {
    clearTimeout(timer);
    return Promise.resolve(false);
  }
}

function readPending() {
  return new Promise((resolve) => {
    chrome.storage.local.get(PEND, (o) => resolve(!!(o && o[PEND])));
  });
}

function setPending(v) {
  return new Promise((resolve) => {
    chrome.storage.local.set({ [PEND]: !!v }, () => resolve());
  });
}

/* 桌面版在不在：GET /fc/health（弹窗里那个状态就靠它，不猜） */
function svcHealth() {
  let timer = 0;
  try {
    const ctrl = new AbortController();
    timer = setTimeout(() => ctrl.abort(), 1500);
    return fetch(SVC.replace("/fc/queue", "/fc/health"), { signal: ctrl.signal })
      .then((res) => (res && res.ok ? res.json() : null))
      .catch(() => null)
      .then((data) => {
        clearTimeout(timer);
        return data && data.ok ? data : null;
      });
  } catch (err) {
    clearTimeout(timer);
    return Promise.resolve(null);
  }
}

/* 整包推一遍：换电脑、刚装扩展、或者桌面版之前没开的时候用它补 */
function pushAll() {
  return readAll().then(async (map) => {
    const list = Object.keys(map).map((k) => map[k]);
    const pushed = await postQueue(list);
    await setPending(!pushed);
    return { ok: pushed, total: list.length };
  });
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== "object") return false;

  if (msg.type === "fc:push") {
    if (!Array.isArray(msg.items)) {
      sendResponse({ ok: false });
      return false;
    }
    readAll().then(async (map) => {
      msg.items.forEach((it) => {
        if (!it || !it.id) return;
        const key = (it.platform || "douyin") + ":" + it.id;
        map[key] = map[key] ? mergeItem(map[key], it) : it;
      });
      const ok = await writeAll(map);
      /* 顺手推给桌面版：上次没推成功就整包补推，成功就只推这批新的 */
      const pending = await readPending();
      const batch = pending ? Object.keys(map).map((k) => map[k]) : msg.items;
      const pushed = await postQueue(batch);
      await setPending(!pushed);
      sendResponse({ ok: ok, total: Object.keys(map).length, pushed: pushed });
    });
    return true; /* 异步回包 */
  }

  if (msg.type === "fc:diag") {
    chrome.storage.local.set({ [DIAG]: msg.diag || null }, () => {
      sendResponse({ ok: !chrome.runtime.lastError });
    });
    return true;
  }

  if (msg.type === "fc:stat") {
    chrome.storage.local.get([KEY, DIAG, PAUSE, BRIDGE], (o) => {
      const map = (o && o[KEY]) || {};
      const list = Object.keys(map).map((k) => map[k]);
      list.sort((a, b) => (b.at || 0) - (a.at || 0));
      sendResponse({
        ok: true,
        total: list.length,
        recent: list.slice(0, 5),
        diag: (o && o[DIAG]) || null,
        paused: !!(o && o[PAUSE]),
        bridge: (o && o[BRIDGE]) || null,
      });
    });
    return true;
  }

  /* 画布页的内容脚本报到 */
  if (msg.type === "fc:bridge") {
    chrome.storage.local.set({ [BRIDGE]: { at: Date.now(), href: msg.href || "" } }, () => {
      sendResponse({ ok: !chrome.runtime.lastError });
    });
    return true;
  }

  /* 暂停 / 继续采集：状态放 storage，内容脚本监听 onChanged 立即生效 */
  if (msg.type === "fc:pause") {
    chrome.storage.local.set({ [PAUSE]: !!msg.paused }, () => {
      sendResponse({ ok: !chrome.runtime.lastError, paused: !!msg.paused });
    });
    return true;
  }

  if (msg.type === "fc:clear") {
    writeAll({}).then((ok) => sendResponse({ ok: ok }));
    return true;
  }

  /* 弹窗：桌面端在不在 */
  if (msg.type === "fc:svc-stat") {
    svcHealth().then((data) => {
      sendResponse({
        ok: true,
        up: !!data,
        port: (data && data.port) || 8124,
        remote: (data && data.queue) || 0,
      });
    });
    return true;
  }

  /* 弹窗：把 storage 里的整包推给桌面端 */
  if (msg.type === "fc:svc-push-all") {
    pushAll().then((res) => sendResponse(res));
    return true;
  }

  return false;
});

/* 装完 / 刷新扩展、浏览器刚起来时，先把已有的整包补推一次（桌面版没开就静默失败） */
chrome.runtime.onInstalled.addListener(() => {
  pushAll();
});
chrome.runtime.onStartup.addListener(() => {
  pushAll();
});

/* 画布页直连（externally_connectable）：内容脚本注入不进去时，页面靠这条路拿队列 */
chrome.runtime.onMessageExternal.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== "object") return false;

  if (msg.type === "fc:get-queue") {
    readAll().then((map) => {
      const list = Object.keys(map).map((k) => map[k]);
      sendResponse({ ok: true, total: list.length, items: list });
    });
    return true;
  }

  return false;
});
