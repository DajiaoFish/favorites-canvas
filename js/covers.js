/* covers.js — 网页版的封面本机缓存
   抖音的封面图链接过几天就失效，卡片会变成空白的占位块。这里把已经出现在画板
   里的封面图存进本机 IndexedDB，画的时候优先用本地那份。
   只处理画板里已有的封面地址：不主动发现内容、不请求任何列表接口；
   图取不到就放过这张，不伪造请求头、不绕过任何限制；图片只留在本机，不上传。 */
(function () {
  "use strict";

  /* 桌面版由主进程把封面下载成文件，这里不插手 */
  if (window.FCDesktop) return;

  const DB_NAME = "fc-covers";
  const DB_VER = 1;
  const STORE = "blobs";

  /* 封面地址 → blob: 地址。渲染时是同步取，所以必须放在内存里 */
  const mem = new Map();
  /* 已经在库里查过的地址，别每次都翻一遍 */
  const checked = new Set();
  /* 同一张图同时只下载一次 */
  const busy = new Map();

  let dbPromise = null;
  let persistAsked = false;

  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VER);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbPromise;
  }

  async function idbGet(url) {
    try {
      const db = await openDB();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, "readonly");
        const req = tx.objectStore(STORE).get(url);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      });
    } catch (err) {
      return null;
    }
  }

  async function idbPut(url, blob) {
    try {
      const db = await openDB();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, "readwrite");
        tx.objectStore(STORE).put(blob, url);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error);
      });
    } catch (err) {
      return false;
    }
  }

  function askPersist() {
    if (persistAsked) return;
    persistAsked = true;
    try {
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
    } catch (err) {
      /* 浏览器不给持久化也没关系，清理缓存时一起丢掉而已 */
    }
  }

  function wrap(url, blob) {
    if (!blob || !blob.size) return "";
    const obj = URL.createObjectURL(blob);
    mem.set(url, obj);
    return obj;
  }

  /* 渲染时用：本地存过就返回 blob: 地址，没存过返回空串 */
  function src(url) {
    return mem.get(String(url || "")) || "";
  }

  function has(url) {
    return mem.has(String(url || ""));
  }

  /* 页面打开 / 切画板时把库里存过的封面读回内存，返回这次新命中的张数 */
  async function hydrate(urls) {
    let hit = 0;
    const list = Array.from(new Set(urls.map((u) => String(u || ""))));
    await Promise.all(
      list.map(async (u) => {
        if (!/^https?:/i.test(u)) return;
        if (mem.has(u)) return;
        if (checked.has(u)) return;
        checked.add(u);
        const blob = await idbGet(u);
        if (blob && wrap(u, blob)) hit += 1;
      })
    );
    return hit;
  }

  /* 存一张：先把图取回来，拿到了才写库；取不到就抛错，由调用方记一次失败 */
  async function save(url) {
    const key = String(url || "");
    if (!key) throw new Error("空地址");
    if (mem.has(key)) return mem.get(key);
    if (busy.has(key)) return busy.get(key);

    const job = (async () => {
      /* 正常的一个图片请求，跟页面里 <img> 拿图一样，不带任何伪造的身份 */
      const res = await fetch(key, { mode: "cors", credentials: "omit" });
      if (!res.ok) throw new Error("HTTP " + res.status);
      const blob = await res.blob();
      if (!blob || blob.size < 256) throw new Error("空图");
      const ok = await idbPut(key, blob);
      if (!ok) throw new Error("存不下");
      checked.add(key);
      askPersist();
      return wrap(key, blob);
    })();

    busy.set(key, job);
    try {
      return await job;
    } finally {
      busy.delete(key);
    }
  }

  async function stats() {
    try {
      const db = await openDB();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, "readonly");
        const req = tx.objectStore(STORE).openCursor();
        let count = 0;
        let bytes = 0;
        req.onsuccess = () => {
          const cur = req.result;
          if (!cur) {
            resolve({ count: count, bytes: bytes });
            return;
          }
          count += 1;
          const v = cur.value;
          if (v && v.size) bytes += v.size;
          cur.continue();
        };
        req.onerror = () => reject(req.error);
      });
    } catch (err) {
      return { count: 0, bytes: 0 };
    }
  }

  async function clear() {
    mem.forEach((obj) => {
      try {
        URL.revokeObjectURL(obj);
      } catch (err) {
        /* 已经失效的地址不用管 */
      }
    });
    mem.clear();
    checked.clear();
    try {
      const db = await openDB();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, "readwrite");
        tx.objectStore(STORE).clear();
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error);
      });
    } catch (err) {
      /* 打不开库就等于没缓存，没得清 */
    }
  }

  window.Covers = {
    src: src,
    has: has,
    hydrate: hydrate,
    save: save,
    stats: stats,
    clear: clear,
  };
})();
