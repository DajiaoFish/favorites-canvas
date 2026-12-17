/* douyin-collect.js — 隔离世界（world: ISOLATED, document_start）
   归一化 / 去重 / 防抖 / 分批发货。对应条款：C-7 / C-8 / N-1 ~ N-8 / D-04 ~ D-09 / D-13 ~ D-16 */
(function () {
  "use strict";
  if (window.__FC_COLLECT__) return;
  window.__FC_COLLECT__ = 1;

  var BATCH = "__fc_batch__";
  var PATH = "__fc_path__";
  var PLATFORM = "douyin";
  var MAX_BATCH = 200;   /* D-16 单批上限 */
  var FLUSH_MS = 2600;   /* §6 防抖 */
  var RETRY_MS = 8000;   /* D-15 失败重发 */

  var records = new Map();  /* key = platform:id（C-8） */
  var pending = new Map();  /* key -> item，待投递 */
  var flushTimer = 0;

  /* 暂停采集：从 storage 读，弹窗一点就地生效，不用刷新抖音 */
  var paused = false;
  try {
    chrome.storage.local.get("fc.paused", function (o) {
      paused = !!(o && o["fc.paused"]);
      diag.paused = paused;
      report();
    });
    chrome.storage.onChanged.addListener(function (ch, area) {
      if (area === "local" && ch["fc.paused"]) {
        paused = !!ch["fc.paused"].newValue;
        diag.paused = paused;
        report(); /* 立刻把状态告诉弹窗，不用等下一批 */
      }
    });
  } catch (e) {
    /* 拿不到 storage 就当不暂停 */
  }

  /* 诊断：把当前页、主世界真实请求过的路径、截获批次上报，弹窗里能直接看 */
  var diag = { href: "", paths: [], batches: 0, hits: 0, at: 0, ok: true };
  var diagTimer = 0;

  function pageHref() {
    return (location.origin || "") + (location.pathname || "") + (location.search || "");
  }

  function report() {
    clearTimeout(diagTimer);
    diagTimer = setTimeout(function () {
      diag.href = pageHref();
      diag.at = Date.now();
      try {
        chrome.runtime.sendMessage({ type: "fc:diag", diag: diag }, function () {
          void chrome.runtime.lastError;
        });
      } catch (e) {
        /* 扩展上下文失效时忽略 */
      }
    }, 900);
  }

  function warn(msg) {
    try {
      console.warn("[FC] " + msg);
    } catch (e) {
      /* 忽略 */
    }
  }

  /* N-1 / D-06：id 只认 15~25 位字符串；数字形态超出安全整数范围一律丢 */
  function readAwemeId(v) {
    if (typeof v === "string") return /^\d{15,25}$/.test(v) ? v : "";
    if (typeof v === "number") return Number.isSafeInteger(v) ? String(v) : "";
    return "";
  }

  function toHttps(u) {
    return String(u || "").replace(/^http:\/\//i, "https://");
  }

  /* N-3 / D-05：cover → origin_cover → dynamic_cover，取 url_list 末位（尺寸最大） */
  function pickCover(video) {
    var cands = [video.cover, video.origin_cover, video.dynamic_cover];
    for (var i = 0; i < cands.length; i++) {
      var c = cands[i];
      if (c && Array.isArray(c.url_list) && c.url_list.length) {
        return toHttps(c.url_list[c.url_list.length - 1]);
      }
    }
    return "";
  }

  function normTitle(s) {
    return String(s == null ? "" : s).replace(/\s+/g, " ").trim().slice(0, 300); /* N-2 */
  }

  function normTags(title) {
    var m = title.match(/#[^\s#]+/g) || []; /* N-6 */
    var out = [];
    for (var i = 0; i < m.length && out.length < 10; i++) {
      var t = m[i].slice(1);
      if (t && out.indexOf(t) === -1) out.push(t);
    }
    return out;
  }

  function normalize(it) {
    if (!it || typeof it !== "object") return null;

    if (typeof it.aweme_id === "number" && !Number.isSafeInteger(it.aweme_id)) {
      warn("丢弃一条：aweme_id 超出安全整数，精度已丢失");
      return null;
    }
    var id = readAwemeId(it.aweme_id);
    if (!id) return null;

    var v = it.video && typeof it.video === "object" ? it.video : {};
    var title = normTitle(it.desc);          /* N-2，允许为空（D-07） */
    var cover = pickCover(v);                /* N-3 */
    var dur = 0;                             /* N-4 / D-04：毫秒转秒 */
    if (v.duration != null) {
      var s = Math.round(Number(v.duration) / 1000);
      if (isFinite(s) && s > 0) dur = s;
    }

    return {
      id: id,
      platform: PLATFORM,
      title: title,
      author: (it.author && it.author.nickname) || "",
      cover: cover,
      url: "https://www.douyin.com/video/" + id, /* N-5 */
      duration: dur,
      kind: cover ? "media" : "text",
      tags: normTags(title),
      at: 0,
    };
  }

  /* §5.1：aweme_list 可能在根上，也可能在 data 里再包一层（T-02） */
  function parseList(j) {
    if (!j || typeof j !== "object") return [];
    var list = null;
    if (Array.isArray(j.aweme_list)) list = j.aweme_list;
    else if (j.data && Array.isArray(j.data.aweme_list)) list = j.data.aweme_list;
    if (!list) return [];

    var out = [];
    for (var i = 0; i < list.length; i++) {
      try {
        var n = normalize(list[i]); /* C-7：单条失败不影响整批 */
        if (n) out.push(n);
      } catch (e) {
        /* 跳过这一条 */
      }
    }
    return out;
  }

  /* C-8 去重 + D-14 只补空字段，不覆盖已有值 */
  function mergeInto(cur, next) {
    var changed = false;
    var fills = ["title", "author", "cover", "url"];
    for (var i = 0; i < fills.length; i++) {
      var f = fills[i];
      if (!cur[f] && next[f]) {
        cur[f] = next[f];
        changed = true;
      }
    }
    if (!cur.duration && next.duration) {
      cur.duration = next.duration;
      changed = true;
    }
    if ((!cur.tags || !cur.tags.length) && next.tags && next.tags.length) {
      cur.tags = next.tags;
      changed = true;
    }
    if (cur.kind === "text" && next.kind === "media") {
      cur.kind = "media";
      changed = true;
    }
    return changed;
  }

  function add(item) {
    if (paused) return; /* 暂停中：新抓到的直接丢，恢复后从当前页面继续 */
    if (!item || !item.id) return;
    var key = item.platform + ":" + item.id;
    var cur = records.get(key);
    if (cur) {
      if (!mergeInto(cur, item)) return;
      pending.set(key, cur);
    } else {
      item.at = Date.now(); /* N-8：入队时刻，不用 create_time */
      records.set(key, item);
      pending.set(key, item);
    }
    schedule();
  }

  function schedule(ms) {
    clearTimeout(flushTimer);
    flushTimer = setTimeout(flush, ms || FLUSH_MS);
  }

  function flush() {
    if (paused) {
      schedule(4000); /* 暂停时手上这批先压着，恢复后自动发 */
      return;
    }
    if (!pending.size) return;
    var batch = [];
    pending.forEach(function (it) {
      if (batch.length < MAX_BATCH) batch.push(it);
    });
    if (!batch.length) return;

    deliver(batch, function (ok) {
      if (!ok) {
        schedule(RETRY_MS); /* D-15：失败保留，下轮重发 */
        return;
      }
      for (var i = 0; i < batch.length; i++) {
        pending.delete(batch[i].platform + ":" + batch[i].id);
      }
      if (pending.size) schedule(600); /* 还有积压，排下一批 */
    });
  }

  function deliver(items, cb) {
    try {
      chrome.runtime.sendMessage({ type: "fc:push", items: items }, function (res) {
        if (chrome.runtime.lastError) {
          cb(false);
          return;
        }
        cb(!!(res && res.ok));
      });
    } catch (e) {
      cb(false);
    }
  }

  /* 主世界转出来的批次 */
  window.addEventListener(
    "message",
    function (e) {
      if (e.source !== window) return;
      var d = e.data;
      if (!d || d.__fc !== 1) return;

      if (d.type === PATH) {
        var p = String(d.url || "");
        if (p && diag.paths.indexOf(p) === -1 && diag.paths.length < 24) {
          diag.paths.push(p);
          report();
        }
        return;
      }
      if (d.type !== BATCH) return;

      var items = parseList(d.data);
      /* 暂停时连计数也不涨，弹窗里不会出现「还在截获」的假象 */
      if (!paused) {
        diag.batches += 1;
        diag.hits += items.length;
      }
      report();
      if (paused) return;
      for (var i = 0; i < items.length; i++) add(items[i]);
    },
    false
  );

  /* §4.3 / §4.4 DOM 兜底：只在自己的主页生效（喜欢 / 收藏 / 收藏夹都在这个页里） */
  function pageOk() {
    var p = location.pathname || "";
    return p === "/user/self" || p.indexOf("/user/self/") === 0;
  }

  function scanDom() {
    if (paused) return 0;
    if (!pageOk()) return 0; /* D-08 / T-13 */
    var links = document.querySelectorAll('a[href*="/video/"], a[href*="/note/"]');
    var n = 0;
    for (var i = 0; i < links.length; i++) {
      try {
        var a = links[i];
        var m = String(a.getAttribute("href") || "").match(/\/(?:video|note)\/(\d{8,})/);
        if (!m) continue;
        var title = normTitle(a.innerText || a.textContent || "");
        if (!title) continue;
        if (title.indexOf("违法和不良信息举报") !== -1) continue; /* T-16 */
        var img = a.querySelector("img");
        var cover = img ? toHttps(img.currentSrc || img.src || "") : "";
        add({
          id: m[1],
          platform: PLATFORM,
          title: title,
          author: "",
          cover: cover,
          url: "https://www.douyin.com/video/" + m[1],
          duration: 0,
          kind: cover ? "media" : "text",
          tags: normTags(title),
          at: 0,
        });
        n++;
      } catch (e) {
        /* 单个节点失败不影响其他 */
      }
    }
    return n;
  }

  function watchDom() {
    var t = 0;
    try {
      var obs = new MutationObserver(function () {
        clearTimeout(t);
        t = setTimeout(scanDom, 900); /* D-13 节流 */
      });
      obs.observe(document.documentElement, { childList: true, subtree: true });
    } catch (e) {
      /* 拿不到 documentElement 就只靠周期兜底 */
    }
    setInterval(scanDom, 12000); /* D-13 周期全扫兜底 */
    setTimeout(scanDom, 2000);
  }

  watchDom();
  report();
  /* 抖音是单页应用，切 Tab 不刷新，定时把当前地址同步给弹窗 */
  setInterval(function () {
    if (diag.href !== pageHref()) report();
  }, 3000);
})();
