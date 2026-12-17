/* canvas-bridge.js — 画布页的桥
   内容脚本运行在画布页，把 chrome.storage 里的队列用 postMessage 交给页面自己处理。
   扩展不读写画布页的 localStorage，页面自己落盘。 */
(function () {
  "use strict";
  if (window.__FC_BRIDGE__) return;
  window.__FC_BRIDGE__ = 1;

  /* 在 DOM 上留个记号：页面自己能读到，用来区分「扩展没注入」和「注入了但没数据」
     顺便把真实扩展 ID 写出去：换目录重装扩展后 ID 会变，页面写死就会连不上 */
  try {
    document.documentElement.setAttribute("data-fc-bridge", "1");
    if (chrome && chrome.runtime && chrome.runtime.id) {
      document.documentElement.setAttribute("data-fc-ext-id", chrome.runtime.id);
    }
  } catch (e) {
    /* 忽略 */
  }

  var KEY = "fc.items";

  function toArray(map) {
    if (!map || typeof map !== "object") return [];
    return Object.keys(map)
      .map(function (k) {
        return map[k];
      })
      .filter(Boolean);
  }

  function push(map) {
    var items = toArray(map);
    try {
      /* 先报个到：队列是空的也要让页面知道桥活着 */
      window.postMessage({ __fc: 1, type: "fc-bridge", total: items.length }, location.origin);
      window.postMessage({ __fc: 1, type: "fc-inbox", items: items }, location.origin);
    } catch (e) {
      /* 页面还没准备好就等下一次 */
    }
  }

  function load() {
    /* 先报到：让扩展那边知道桥进了哪个页面（弹窗里能看到） */
    try {
      chrome.runtime.sendMessage({ type: "fc:bridge", href: location.href }, function () {
        void chrome.runtime.lastError;
      });
    } catch (e) {
      /* 忽略 */
    }
    try {
      chrome.storage.local.get(KEY, function (o) {
        if (chrome.runtime.lastError) return;
        push(o && o[KEY]);
      });
    } catch (e) {
      /* 扩展上下文失效时静默 */
    }
  }

  load();
  window.addEventListener("load", load);
  document.addEventListener("DOMContentLoaded", load);

  /* 页面那边会定时敲门，敲一次就把队列再推一遍，避免首次推送错过时机 */
  window.addEventListener(
    "message",
    function (e) {
      if (e.source !== window) return;
      var d = e.data;
      if (d && d.__fc === 1 && d.type === "fc-ping") load();
    },
    false
  );

  try {
    chrome.storage.onChanged.addListener(function (ch, area) {
      if (area !== "local" || !ch[KEY]) return;
      push(ch[KEY].newValue);
    });
  } catch (e) {
    /* 忽略 */
  }
})();
