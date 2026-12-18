/* app.js — 交互、菜单、导入导出 */
(function () {
  "use strict";

  const S = window.Store;
  const B = window.Board;

  const stage = document.querySelector("#stage");
  const viewport = document.querySelector("#viewport");
  const marqueeEl = document.querySelector("#marquee");
  const ctxMenu = document.querySelector("#ctxMenu");
  const fileInput = document.querySelector("#fileInput");
  const clipboardSink = document.querySelector("#clipboardSink");
  const emptyTip = document.querySelector("#emptyTip");
  const hintEl = document.querySelector("#hint");
  const hintHTML = hintEl.innerHTML;

  const rightTabs = document.querySelector("#rightTabs");
  const pasteInput = document.querySelector("#pasteInput");
  const pasteGo = document.querySelector("#pasteGo");
  const pasteCountEl = document.querySelector("#pasteCount");
  const inboxEl = document.querySelector("#inbox");
  const inboxCount = document.querySelector("#inboxCount");
  const inboxPlace = document.querySelector("#inboxPlace");
  const inboxClear = document.querySelector("#inboxClear");
  const dropZone = document.querySelector("#dropZone");
  const jsonPick = document.querySelector("#jsonPick");
  const jsonExport = document.querySelector("#jsonExport");
  const floatBar = document.querySelector("#floatBar");
  const railBadge = document.querySelector("#railBadge");
  const extBadge = document.querySelector("#extBadge");
  const extDot = document.querySelector("#extDot");
  const extText = document.querySelector("#extText");
  const extStatusRow = document.querySelector(".ext-status");
  const svcBox = document.querySelector("#svcBox");
  const svcBanner = document.querySelector("#svcBanner");
  const svcText = document.querySelector("#svcText");
  const svcRestart = document.querySelector("#svcRestart");
  const webBox = document.querySelector("#webBox");
  const webBanner = document.querySelector("#webBanner");
  const webText = document.querySelector("#webText");
  const webRecheck = document.querySelector("#webRecheck");
  const worldEl = document.querySelector("#world");

  let spaceDown = false;
  let interaction = null;
  /* 正在编辑的文字框：缩放 / 拖动 / 点别处之前得先把文字落库 */
  let activeEdit = null;
  /* 左侧树的拖拽：正在拖谁、当前高亮的落点 */
  let dragItem = null;
  let dropKey = "";
  /* 卡片的内部剪贴板：Ctrl+C / Ctrl+V 在同一应用内跨画板用 */
  let cardClipboard = null;
  const history = [];

  /* 导入去重开关：默认开，关掉之后同一条视频可以重复收进来 */
  const DEDUP_KEY = "fc.dedup";
  let dedupOn = true;
  try {
    dedupOn = localStorage.getItem(DEDUP_KEY) !== "0";
  } catch (err) {
    dedupOn = true;
  }

  function renderDedup() {
    const btn = document.querySelector("#dedupToggle");
    const hint = document.querySelector("#dedupHint");
    if (!btn) return;
    btn.classList.toggle("is-on", dedupOn);
    btn.setAttribute("aria-checked", dedupOn ? "true" : "false");
    if (hint) hint.textContent = dedupOn ? "已有的会跳过" : "可以重复收进来";
  }

  /* ── 小工具 ───────────────────────────────────────── */
  function b() {
    return S.board();
  }

  function cardById(id) {
    return b().cards.find((c) => c.id === id);
  }

  function groupById(id) {
    return b().groups.find((g) => g.id === id);
  }

  function elOfCard(id) {
    return B.els.layerCards.querySelector('.card[data-id="' + id + '"]');
  }

  const redoStack = [];

  function snapState() {
    const cur = b();
    return JSON.stringify({ cards: cur.cards, groups: cur.groups, edges: cur.edges });
  }

  function snapshot() {
    history.push(snapState());
    if (history.length > 40) history.shift();
    redoStack.length = 0;
  }

  function applySnap(json) {
    const prev = JSON.parse(json);
    const cur = b();
    cur.cards = prev.cards;
    cur.groups = prev.groups;
    cur.edges = prev.edges;
    S.state.selection = [];
    B.render();
    renderInspector();
    renderSidebars();
    S.save();
  }

  function undo() {
    if (!history.length) return;
    redoStack.push(snapState());
    applySnap(history.pop());
  }

  function redo() {
    if (!redoStack.length) return;
    history.push(snapState());
    applySnap(redoStack.pop());
  }

  /* ── 选中 ─────────────────────────────────────────── */
  function setSelection(ids, additive) {
    fbColorOpen = false;
    if (additive) {
      const set = new Set(S.state.selection);
      ids.forEach((id) => (set.has(id) ? set.delete(id) : set.add(id)));
      S.state.selection = Array.from(set);
    } else {
      S.state.selection = ids.slice();
    }
    B.markSelection();
    renderInspector();
  }

  function clearSelection() {
    S.state.selection = [];
    clearFlash();
    B.markSelection();
    renderInspector();
  }

  /* ── 复制 / 粘贴：卡片连同它们之间的连线一起搬 ───── */
  function copySelection() {
    const ids = S.state.selection;
    if (!ids.length) return;
    const bd = b();
    const cards = bd.cards.filter((c) => ids.indexOf(c.id) >= 0);
    if (!cards.length) return;
    const edges = bd.edges.filter(
      (x) =>
        x.from.type === "card" &&
        x.to.type === "card" &&
        ids.indexOf(x.from.id) >= 0 &&
        ids.indexOf(x.to.id) >= 0
    );
    cardClipboard = JSON.parse(JSON.stringify({ cards: cards, edges: edges }));
  }

  function pasteCards() {
    if (!cardClipboard || !cardClipboard.cards.length) return;
    snapshot();
    const bd = b();
    let order = bd.cards.reduce((m, c) => Math.max(m, c.order), -1) + 1;
    const idMap = {};
    const created = cardClipboard.cards.map((c) => {
      const copy = JSON.parse(JSON.stringify(c));
      idMap[c.id] = copy.id = S.uid("card");
      copy.order = order++;
      copy.x = Math.round((c.x || 0) + 28);
      copy.y = Math.round((c.y || 0) + 28);
      return copy;
    });
    bd.cards.push(...created);
    cardClipboard.edges.forEach((x) => {
      const from = idMap[x.from.id];
      const to = idMap[x.to.id];
      if (!from || !to) return;
      bd.edges.push({
        id: S.uid("edge"),
        from: { type: "card", id: from },
        to: { type: "card", id: to },
        fromSide: x.fromSide,
        toSide: x.toSide,
        color: x.color,
        label: x.label,
      });
    });
    /* 粘到别的画板时，原坐标可能不在视野里，那就摆到视野中心 */
    const size = B.viewportSize();
    const v = B.getView();
    const view = {
      x: -v.x / v.scale,
      y: -v.y / v.scale,
      w: size.w / v.scale,
      h: size.h / v.scale,
    };
    let x1 = Infinity;
    let y1 = Infinity;
    let x2 = -Infinity;
    let y2 = -Infinity;
    created.forEach((c) => {
      x1 = Math.min(x1, c.x);
      y1 = Math.min(y1, c.y);
      x2 = Math.max(x2, c.x + (c.w || S.CARD_W));
      y2 = Math.max(y2, c.y + S.cardHeight(c));
    });
    if (x1 > view.x + view.w || x2 < view.x || y1 > view.y + view.h || y2 < view.y) {
      const dx = Math.round(view.x + view.w / 2 - (x1 + x2) / 2);
      const dy = Math.round(view.y + view.h / 2 - (y1 + y2) / 2);
      created.forEach((c) => {
        c.x += dx;
        c.y += dy;
      });
    }
    S.state.selection = created.map((c) => c.id);
    B.render();
    renderInspector();
    renderSidebars();
    /* 空画板粘了东西进来，那句“这张画布还空着”要收掉 */
    updateEmptyTip();
    S.save();
  }

  /* ── 板内自由画布：拖动方块 / 胶囊 / 输出框 ─────────── */
  function beginBlockDrag(card, unit, e) {
    interaction = {
      mode: "blockDrag",
      card,
      unit,
      host: unit.parentElement,
      px: e.clientX,
      py: e.clientY,
      x0: unit.offsetLeft,
      y0: unit.offsetTop,
      scale: B.getView().scale || 1,
      moved: false,
      pid: e.pointerId,
    };
  }

  function applyBlockDrag(e) {
    const it = interaction;
    if (it.mode !== "blockDrag") return;
    /* 先走 4px 死区：没动就当双击编辑，别抢 */
    if (!it.moved) {
      if (Math.hypot(e.clientX - it.px, e.clientY - it.py) < 4) return;
      snapshot();
      it.moved = true;
      try {
        viewport.setPointerCapture(it.pid);
      } catch (err) {
        /* noop */
      }
    }
    const dx = (e.clientX - it.px) / it.scale;
    const dy = (e.clientY - it.py) / it.scale;
    const b = B.sheetBounds(it.unit, it.host);
    it.unit.style.left = Math.round(Math.min(b.maxX, Math.max(b.minX, it.x0 + dx))) + "px";
    it.unit.style.top = Math.round(Math.min(b.maxY, Math.max(b.minY, it.y0 + dy))) + "px";
    B.sheetWires(it.unit.closest(".card"), it.card);
  }

  /* ── 甘特图：拖红线改「今天」 ─────────────────────── */
  function applyGanttToday(e) {
    const it = interaction;
    const box = it.box || it.el.parentElement;
    const width = box ? box.clientWidth : 0;
    if (!width) return;
    if (!it.moved) {
      snapshot();
      it.moved = true;
    }
    const N = (it.card.days || []).length || 1;
    const rect = box.getBoundingClientRect();
    const scale = B.getView().scale || 1;
    const local = (e.clientX - rect.left) / scale;
    const ratio = Math.max(0, Math.min(1, local / width));
    it.card.today = Math.round(ratio * N * 10) / 10;
    it.el.style.left = (ratio * 100).toFixed(4) + "%";
    updateSheetFoot(it.card);
  }

  /* ── 甘特图：拖任务条 —— 两端改长短，中段整体挪 ────── */
  function ganttTask(card, id) {
    let hit = null;
    (card.groups || []).forEach((g) => {
      const t = (g.tasks || []).find((x) => x.id === id);
      if (t) hit = t;
    });
    return hit;
  }

  function ganttGroupOfTask(card, id) {
    let hit = null;
    (card.groups || []).forEach((g) => {
      if ((g.tasks || []).some((x) => x.id === id)) hit = g;
    });
    return hit;
  }

  function applyGanttBar(e) {
    const it = interaction;
    if (it.mode !== "ganttBar") return;
    if (!it.moved) {
      if (Math.abs(e.clientX - it.x0) < 2) return;
      snapshot();
      it.moved = true;
      it.bar.classList.add("dragging");
    }
    const N = (it.card.days || []).length || 1;
    const scale = B.getView().scale || 1;
    const dayW = it.track.clientWidth / N || 1;
    const dDays = (e.clientX - it.x0) / scale / dayW;
    let start = it.start0;
    let len = it.len0;
    if (it.side === "m") {
      start = Math.max(0, Math.min(N - len, it.start0 + dDays));
    } else if (it.side === "l") {
      const end = it.start0 + it.len0;
      start = Math.max(0, Math.min(end - 0.4, it.start0 + dDays));
      len = end - start;
    } else {
      len = Math.max(0.4, Math.min(N - it.start0, it.len0 + dDays));
    }
    start = Math.round(start * 10) / 10;
    len = Math.round(Math.max(0.4, len) * 10) / 10;
    it.task.start = start;
    it.task.len = len;
    it.bar.style.left = (start / N) * 100 + "%";
    it.bar.style.width = (len / N) * 100 + "%";
    ganttTip(it, start, len, N);
  }

  /* 拖动时在条旁边浮一句「D2 → D4 · 2 天」，松手就收 */
  function ganttTip(it, start, len, N) {
    const rows = it.track.closest(".gt-rows");
    if (!rows) return;
    if (!it.tip) {
      it.tip = document.createElement("div");
      it.tip.className = "gt-tip";
      rows.appendChild(it.tip);
    }
    const days = it.card.days || [];
    const a = days[Math.min(N - 1, Math.max(0, Math.round(start)))] || "D" + (Math.round(start) + 1);
    const endIdx = Math.min(N - 1, Math.max(0, Math.ceil(start + len) - 1));
    const b = days[endIdx] || "D" + (endIdx + 1);
    it.tip.textContent = a + " → " + b + " · " + len + " 天";
    const br = it.bar.getBoundingClientRect();
    const rr = rows.getBoundingClientRect();
    const scale = B.getView().scale || 1;
    const cx = (br.left - rr.left) / scale + br.width / scale / 2;
    let top = (br.top - rr.top) / scale - 34;
    if (top < 2) top = (br.bottom - rr.top) / scale + 6;
    it.tip.style.left = Math.round(cx) + "px";
    it.tip.style.top = Math.round(top) + "px";
  }

  /* ── 面积占比图的块：四角四边改大小，面积变了占比跟着重算 ── */
  function beginBlockResize(card, unit, dir, e) {
    const isSeg = String(unit.dataset.blk || "").indexOf("seg:") === 0;
    interaction = {
      mode: "blockResize",
      card,
      unit,
      dir,
      host: unit.parentElement,
      px: e.clientX,
      py: e.clientY,
      x0: unit.offsetLeft,
      y0: unit.offsetTop,
      w0: unit.offsetWidth,
      h0: unit.offsetHeight,
      /* 面积占比图：把兄弟块记下来，缩放时让贴着的邻居让位 */
      peers: isSeg ? rtPeers(unit) : null,
      scale: B.getView().scale || 1,
      moved: false,
      pid: e.pointerId,
    };
    /* 正在拖的这块不要过渡，否则会跟不上鼠标 */
    unit.classList.add("be-resizing");
  }

  /* 同一张板上其余的块，先记住它们现在的位置和大小 */
  function rtPeers(unit) {
    const host = unit.parentElement;
    if (!host) return [];
    return Array.prototype.slice
      .call(host.querySelectorAll(".rt-block"))
      .filter((n) => n !== unit)
      .map((n) => ({
        el: n,
        x0: n.offsetLeft,
        y0: n.offsetTop,
        w0: n.offsetWidth,
        h0: n.offsetHeight,
      }));
  }

  /* 贴着这条边的邻居能退多少：退到最小块就不能再退 */
  function rtEdgeCap(peers, hit, avail, minSize) {
    let cap = null;
    peers.forEach((p) => {
      if (!hit(p)) return;
      const room = avail(p) - minSize;
      cap = cap == null ? room : Math.min(cap, room);
    });
    return cap;
  }

  function applyBlockResize(e) {
    const it = interaction;
    if (it.mode !== "blockResize") return;
    if (!it.moved) {
      if (Math.hypot(e.clientX - it.px, e.clientY - it.py) < 2) return;
      snapshot();
      it.moved = true;
      try {
        viewport.setPointerCapture(it.pid);
      } catch (err) {
        /* noop */
      }
    }
    let dx = (e.clientX - it.px) / it.scale;
    let dy = (e.clientY - it.py) / it.scale;
    const d = it.dir || "se";
    const host = it.host;
    const maxW = host.clientWidth;
    const maxH = host.clientHeight;
    const minW = 64;
    const minH = 44;
    const MINP = 56;
    const a = { x: it.x0, y: it.y0, w: it.w0, h: it.h0 };

    /* 邻居让位：先将位移收在邻居能退的范围内 */
    if (it.peers && it.peers.length) {
      const near = (m, n) => Math.abs(m - n) <= 16;
      const ovY = (p) => Math.min(p.y0 + p.h0, a.y + a.h) - Math.max(p.y0, a.y) > 4;
      const ovX = (p) => Math.min(p.x0 + p.w0, a.x + a.w) - Math.max(p.x0, a.x) > 4;
      if (d.indexOf("e") >= 0) {
        const cap = rtEdgeCap(it.peers, (p) => near(p.x0, a.x + a.w) && ovY(p), (p) => p.w0, MINP);
        if (cap != null) dx = Math.min(dx, Math.max(0, cap));
      }
      if (d.indexOf("w") >= 0) {
        const cap = rtEdgeCap(it.peers, (p) => near(p.x0 + p.w0, a.x) && ovY(p), (p) => p.w0, MINP);
        if (cap != null) dx = Math.max(dx, Math.min(0, -cap));
      }
      if (d.indexOf("s") >= 0) {
        const cap = rtEdgeCap(it.peers, (p) => near(p.y0, a.y + a.h) && ovX(p), (p) => p.h0, MINP);
        if (cap != null) dy = Math.min(dy, Math.max(0, cap));
      }
      if (d.indexOf("n") >= 0) {
        const cap = rtEdgeCap(it.peers, (p) => near(p.y0 + p.h0, a.y) && ovX(p), (p) => p.h0, MINP);
        if (cap != null) dy = Math.max(dy, Math.min(0, -cap));
      }
    }

    let x = it.x0;
    let y = it.y0;
    let w = it.w0;
    let h = it.h0;

    if (d.indexOf("e") >= 0) w = Math.max(minW, Math.min(maxW - x, it.w0 + dx));
    if (d.indexOf("w") >= 0) {
      const nx = Math.max(0, Math.min(it.x0 + it.w0 - minW, it.x0 + dx));
      w = it.x0 + it.w0 - nx;
      x = nx;
    }
    if (d.indexOf("s") >= 0) h = Math.max(minH, Math.min(maxH - y, it.h0 + dy));
    if (d.indexOf("n") >= 0) {
      const ny = Math.max(0, Math.min(it.y0 + it.h0 - minH, it.y0 + dy));
      h = it.y0 + it.h0 - ny;
      y = ny;
    }

    it.unit.style.left = Math.round(x) + "px";
    it.unit.style.top = Math.round(y) + "px";
    it.unit.style.width = Math.round(w) + "px";
    it.unit.style.height = Math.round(h) + "px";

    if (it.peers && it.peers.length) rtShiftPeers(it, a, { x, y, w, h });
    /* 拖动中用已知尺寸算占比，不去读 DOM，手才跟得上 */
    if (it.peers) ratioSyncFast(it, { w, h });
  }

  /* 一条边挪了多少，贴着的邻居就跟着挪多少：一块变大，另一块就变小 */
  function rtShiftPeers(it, a, r) {
    const dE = r.x + r.w - (a.x + a.w);
    const dW = r.x - a.x;
    const dS = r.y + r.h - (a.y + a.h);
    const dN = r.y - a.y;
    const near = (m, n) => Math.abs(m - n) <= 16;
    const ovY = (p) => Math.min(p.y0 + p.h0, r.y + r.h) - Math.max(p.y0, r.y) > 4;
    const ovX = (p) => Math.min(p.x0 + p.w0, r.x + r.w) - Math.max(p.x0, r.x) > 4;
    it.peers.forEach((p) => {
      let px = p.x0;
      let py = p.y0;
      let pw = p.w0;
      let ph = p.h0;
      if (Math.abs(dE) > 0.5 && near(p.x0, a.x + a.w) && ovY(p)) {
        px = p.x0 + dE;
        pw = p.w0 - dE;
      }
      if (Math.abs(dW) > 0.5 && near(p.x0 + p.w0, a.x) && ovY(p)) {
        pw = p.w0 + dW;
      }
      if (Math.abs(dS) > 0.5 && near(p.y0, a.y + a.h) && ovX(p)) {
        py = p.y0 + dS;
        ph = p.h0 - dS;
      }
      if (Math.abs(dN) > 0.5 && near(p.y0 + p.h0, a.y) && ovX(p)) {
        ph = p.h0 + dN;
      }
      p.now = { x: px, y: py, w: pw, h: ph };
      p.el.style.left = Math.round(px) + "px";
      p.el.style.top = Math.round(py) + "px";
      p.el.style.width = Math.round(pw) + "px";
      p.el.style.height = Math.round(ph) + "px";
    });
  }

  /* 拖动过程中用已知的宽高直接算占比，不去读 DOM，省掉每帧重排 */
  function ratioSyncFast(it, r) {
    const list = [{ el: it.unit, w: r.w, h: r.h }];
    (it.peers || []).forEach((p) => {
      const q = p.now || { w: p.w0, h: p.h0 };
      list.push({ el: p.el, w: q.w, h: q.h });
    });
    const areas = list.map((x) => Math.max(1, x.w * x.h));
    const total = areas.reduce((s, a) => s + a, 0) || 1;
    const dur = Math.max(0, Number(it.card.duration) || 0);
    list.forEach((x, i) => {
      const meta = x.el.querySelector(".rt-meta");
      if (!meta) return;
      const pct = Math.round((areas[i] / total) * 1000) / 10;
      meta.textContent = Math.round((dur * pct) / 100) + "s · " + fmtNum(pct) + "%";
    });
    /* 底部统计跟着走：取面积最大的那块 */
    let maxI = 0;
    for (let i = 1; i < areas.length; i++) if (areas[i] > areas[maxI]) maxI = i;
    const sheetEl = it.unit.closest(".card-sheet");
    const footEl = sheetEl && sheetEl.querySelector(".sheet-foot");
    if (footEl) {
      const nameEl = list[maxI].el.querySelector(".rt-name");
      footEl.textContent =
        "总时长 " + Math.round(dur) + " 秒 · " + list.length + " 段 · 最大一块 " +
        (nameEl ? nameEl.textContent : "未命名") + " " +
        fmtNum(Math.round((areas[maxI] / total) * 1000) / 10) + "%";
    }
  }

  /* 卡片缩放完，把块与要点的最终位置写回数据 */
  function ratioPersistRects(card, el) {
    const body = el.querySelector(".rt-body");
    if (!body) return;
    /* 先关掉过渡，否则读到的是动画中间值，松手会弹一下 */
    const hadAnim = body.classList.contains("anim");
    body.classList.remove("anim");
    (card.segs || []).forEach((sg) => {
      const n = body.querySelector('[data-blk="seg:' + sg.id + '"]');
      if (!n) return;
      sg.sx = n.offsetLeft;
      sg.sy = n.offsetTop;
      sg.sw = n.offsetWidth;
      sg.sh = n.offsetHeight;
      (sg.subs || []).forEach((sb) => {
        const s = n.querySelector('[data-blk="sub:' + sg.id + ":" + sb.id + '"]');
        if (!s) return;
        sb.sx = s.offsetLeft;
        sb.sy = s.offsetTop;
        sb.sw = s.offsetWidth;
        sb.sh = s.offsetHeight;
      });
    });
    if (hadAnim) body.classList.add("anim");
  }

  /* 面积 = 占比：按每块的实际面积把 100% 分下去，秒数由总时长换算 */
  function ratioSyncPct(card, host) {
    const blocks = Array.prototype.slice.call(host.querySelectorAll(".rt-block"));
    if (!blocks.length) return;
    const areas = blocks.map((b) => Math.max(1, b.offsetWidth * b.offsetHeight));
    const total = areas.reduce((s, a) => s + a, 0) || 1;
    const dur = Math.max(0, Number(card.duration) || 0);
    blocks.forEach((b, i) => {
      const id = String(b.dataset.blk || "").split(":")[1];
      const sg = (card.segs || []).find((v) => v.id === id);
      if (!sg) return;
      const pct = Math.round((areas[i] / total) * 1000) / 10;
      sg.pct = pct;
      const meta = b.querySelector(".rt-meta");
      if (meta) meta.textContent = Math.round((dur * pct) / 100) + "s · " + fmtNum(pct) + "%";
    });
    S.save();
    updateSheetFoot(card);
  }

  function fmtNum(v) {
    return String(Math.round((Number(v) || 0) * 10) / 10);
  }

  function saveBlockSize(it) {
    const bits = String(it.unit.dataset.blk || "").split(":");
    const kind = bits[0];
    const x = Math.round(it.unit.offsetLeft);
    const y = Math.round(it.unit.offsetTop);
    const w = Math.round(it.unit.offsetWidth);
    const h = Math.round(it.unit.offsetHeight);
    if (kind === "seg") {
      const sg = (it.card.segs || []).find((v) => v.id === bits[1]);
      if (sg) {
        sg.sx = x;
        sg.sy = y;
        sg.sw = w;
        sg.sh = h;
      }
      /* 让过位的邻居也要记下来 */
      (it.peers || []).forEach((p) => {
        if (!p.now) return;
        const id = String(p.el.dataset.blk || "").split(":")[1];
        const nb = (it.card.segs || []).find((v) => v.id === id);
        if (!nb) return;
        nb.sx = Math.round(p.now.x);
        nb.sy = Math.round(p.now.y);
        nb.sw = Math.round(p.now.w);
        nb.sh = Math.round(p.now.h);
      });
    } else if (kind === "sub") {
      const sg = (it.card.segs || []).find((v) => v.id === bits[1]);
      const sb = sg && (sg.subs || []).find((v) => v.id === bits[2]);
      if (sb) {
        sb.sx = x;
        sb.sy = y;
        sb.sw = w;
        sb.sh = h;
      }
    }
    if (it.unit.classList) it.unit.classList.remove("be-resizing");
    S.save();
    /* 块变小之后，里面的要点重新按默认排一遍 */
    const el = elOfCard(it.card.id);
    if (el && (kind === "seg" || kind === "sub")) {
      B.layoutSheet(el, it.card);
      /* 排完再按落定的尺寸重算占比，别按动画中间值算 */
      if (kind === "seg") {
        const host = el.querySelector(".rt-body");
        if (host) ratioSyncPct(it.card, host);
      }
    }
  }

  /* 松手时把块的位置记进数据，下次打开还在原地 */
  function saveBlockPos(it) {
    const bits = String(it.unit.dataset.blk || "").split(":");
    const kind = bits[0];
    const id = bits[1];
    const x = it.unit.offsetLeft;
    const y = it.unit.offsetTop;
    let box = null;
    if (kind === "stage") box = (it.card.stages || []).find((v) => v.id === id);
    else if (kind === "node") box = (it.card.nodes || []).find((v) => v.id === id);
    else if (kind === "in") box = (it.card.inputs || []).find((v) => v.id === id);
    else if (kind === "seg") box = (it.card.segs || []).find((v) => v.id === id);
    else if (kind === "sub") {
      const sg = (it.card.segs || []).find((v) => v.id === id);
      box = sg && (sg.subs || []).find((v) => v.id === bits[2]);
    }
    if (box) {
      box.sx = x;
      box.sy = y;
    } else if (kind === "out") {
      it.card.outSx = x;
      it.card.outSy = y;
    } else if (kind === "track") {
      it.card.trackSx = x;
      it.card.trackSy = y;
    }
    S.save();
  }

  /* ── 板内块：增删都走右键 ─────────────────────────── */
  function addSheetStage(card) {
    snapshot();
    if (card.type === "ratio") {
      card.segs = card.segs || [];
      const sg = { id: newItemId(), name: "新分段", pct: 10, subs: [] };
      card.segs.push(sg);
      S.save();
      refreshSheet(card);
      focusItem(card, '[data-rtname="' + sg.id + '"]');
      return;
    }
    if (card.type === "nine") {
      card.cells = card.cells || [];
      const slot = nineFreeSlot(card.cells);
      const cl = { id: newItemId(), col: slot.col, row: slot.row, span: 1, title: "新一段", text: "" };
      card.cells.push(cl);
      S.save();
      refreshSheet(card);
      focusItem(card, '[data-nvtitle="' + cl.id + '"]');
      return;
    }
    if (card.type === "gantt") {
      card.groups = card.groups && card.groups.length ? card.groups : [{ id: newItemId(), name: "团队一", tasks: [] }];
      const g = card.groups[card.groups.length - 1];
      const t2 = { id: newItemId(), name: "新任务", start: 0, len: 1, done: 0 };
      g.tasks = g.tasks || [];
      g.tasks.push(t2);
      S.save();
      refreshSheet(card);
      focusItem(card, '[data-gptask="' + t2.id + '"]');
      return;
    }
    if (card.type === "lesson") {
      lessonAddItem(card, "goods");
      return;
    }
    if (card.type === "pipeline") {
      card.stages = card.stages || [];
      const st = { id: newItemId(), name: "新工序", note: "", optional: false };
      card.stages.push(st);
      S.save();
      refreshSheet(card);
      focusItem(card, '[data-ppstage="' + st.id + '"]');
    } else {
      card.nodes = card.nodes || [];
      const n = card.nodes.length;
      const nd = { id: newItemId(), name: "新节点", kind: n % 2 ? "tan" : "blue" };
      card.nodes.splice(Math.max(0, n - 1), 0, nd);
      S.save();
      refreshSheet(card);
      focusItem(card, '[data-dgnode="' + nd.id + '"]');
    }
  }

  /* ── 他人案例分析板：加一条做法 / 一条坑，删一条 ──────── */
  function lessonAddItem(card, key) {
    if (!card) return;
    snapshot();
    card[key] = card[key] || [];
    const it = { id: newItemId(), text: "" };
    card[key].push(it);
    S.save();
    refreshSheet(card);
    focusItem(card, '[data-lsitem="' + (key === "bads" ? "bad" : "good") + ":" + it.id + '"]');
  }

  function lessonDelItem(card, key) {
    if (!card) return;
    const bits = String(key).split(":");
    const list = bits[0] === "bad" ? "bads" : "goods";
    snapshot();
    card[list] = (card[list] || []).filter((x) => x.id !== bits[1]);
    S.save();
    refreshSheet(card);
  }

  /* ── 甘特图：加团队 / 加任务 / 加周期 / 加天 / 删周期 ── */
  function ganttPeriodOfDay(card, idx) {
    const list = card.periods || [];
    let acc = 0;
    for (let i = 0; i < list.length; i++) {
      acc += Number(list[i].span) || 1;
      if (idx < acc) return list[i].id;
    }
    return list.length ? list[list.length - 1].id : "";
  }

  /* 周期跨度变了，天数跟着补/裁；越界的任务条收回来，红线也不许跑出去 */
  function ganttSyncDays(card) {
    const N = (card.periods || []).reduce((n, p) => n + (Number(p.span) || 1), 0) || 1;
    card.days = card.days || [];
    while (card.days.length < N) card.days.push("D" + (card.days.length + 1));
    if (card.days.length > N) card.days.length = N;
    card.today = Math.max(0, Math.min(N, Number(card.today) || 0));
    (card.groups || []).forEach((g) => {
      (g.tasks || []).forEach((t) => {
        const st = Math.max(0, Math.min(N, Number(t.start) || 0));
        t.start = st;
        t.len = Math.max(0.4, Math.min(N - st, Number(t.len) || 1));
      });
    });
    return N;
  }

  function ganttAddTask(card, groupId) {
    if (!card) return;
    snapshot();
    card.groups = card.groups && card.groups.length ? card.groups : [{ id: newItemId(), name: "团队一", tasks: [] }];
    const g = card.groups.find((x) => x.id === groupId) || card.groups[card.groups.length - 1];
    const t = { id: newItemId(), name: "新任务", start: 0, len: 1, done: 0 };
    g.tasks = g.tasks || [];
    g.tasks.push(t);
    S.save();
    refreshSheet(card);
    focusItem(card, '[data-gptask="' + t.id + '"]');
  }

  function ganttAddGroup(card, afterId) {
    if (!card) return;
    snapshot();
    card.groups = card.groups || [];
    const g = {
      id: newItemId(),
      name: "新团队",
      tasks: [{ id: newItemId(), name: "新任务", start: 0, len: 1, done: 0 }],
    };
    const at = card.groups.findIndex((x) => x.id === afterId);
    if (at >= 0) card.groups.splice(at + 1, 0, g);
    else card.groups.push(g);
    S.save();
    refreshSheet(card);
    focusItem(card, '[data-gpgroup="' + g.id + '"]');
  }

  function ganttAddPeriod(card) {
    if (!card) return;
    snapshot();
    card.periods = card.periods || [];
    const p = { id: newItemId(), name: "第" + (card.periods.length + 1) + "周期", span: 1 };
    card.periods.push(p);
    ganttSyncDays(card);
    S.save();
    refreshSheet(card);
    focusItem(card, '[data-gpperiod="' + p.id + '"]');
  }

  function ganttAddDay(card, periodId) {
    if (!card) return;
    snapshot();
    const list = card.periods || [];
    const p = list.find((x) => x.id === periodId) || list[list.length - 1];
    if (p) p.span = (Number(p.span) || 1) + 1;
    ganttSyncDays(card);
    S.save();
    refreshSheet(card);
  }

  function ganttDelPeriod(card, periodId) {
    if (!card || (card.periods || []).length <= 1) return;
    snapshot();
    card.periods = card.periods.filter((x) => x.id !== periodId);
    ganttSyncDays(card);
    S.save();
    refreshSheet(card);
  }

  /* 删掉一天：周期里还有别的天就让 span 减一，否则整段周期一起删；至少留一天 */
  function ganttDelDay(card, periodId) {
    if (!card) return;
    const list = card.periods || [];
    const p = list.find((x) => x.id === periodId);
    if (!p) return;
    const span = Number(p.span) || 1;
    if (span > 1) {
      snapshot();
      p.span = span - 1;
    } else if (list.length > 1) {
      snapshot();
      card.periods = list.filter((x) => x.id !== periodId);
    } else {
      return;
    }
    ganttSyncDays(card);
    S.save();
    refreshSheet(card);
  }

  /* 九格：五列 × 两行共十槽，找第一个空槽补进去 */
  function nineFreeSlot(cells) {    const used = {};
    (cells || []).forEach((cl) => {
      if (cl.col == null) return;
      const span = Number(cl.span) || 1;
      for (let k = 0; k < span; k++) used[cl.col + "|" + (Number(cl.row) + k)] = 1;
    });
    for (let r = 0; r < 2; r++) {
      for (let c = 0; c < 5; c++) {
        if (!used[c + "|" + r]) return { col: c, row: r };
      }
    }
    return { col: 0, row: 0 };
  }

  /* 面积占比图：往某一块里加一条要点 */
  function addSheetSub(card, segId) {
    const sg = (card.segs || []).find((v) => v.id === segId);
    if (!sg) return;
    snapshot();
    sg.subs = sg.subs || [];
    const sb = { id: newItemId(), name: "要点", sec: 5 };
    sg.subs.push(sb);
    S.save();
    refreshSheet(card);
    focusItem(card, '[data-rtname="' + sg.id + ":" + sb.id + '"]');
  }

  function addSheetInput(card) {    snapshot();
    card.inputs = card.inputs || [];
    const it = { id: newItemId(), name: "新输入" };
    card.inputs.push(it);
    S.save();
    refreshSheet(card);
    focusItem(
      card,
      card.type === "pipeline" ? '[data-ppin="' + it.id + '"]' : '[data-dgin="' + it.id + '"]'
    );
  }

  function delSheetBlock(card, key) {
    const bits = String(key).split(":");
    const kind = bits[0];
    const id = bits[1];
    if (
      kind !== "stage" &&
      kind !== "node" &&
      kind !== "in" &&
      kind !== "track" &&
      kind !== "seg" &&
      kind !== "sub" &&
      kind !== "cell" &&
      kind !== "task" &&
      kind !== "grp"
    )
      return;
    snapshot();
    if (kind === "stage") card.stages = (card.stages || []).filter((x) => x.id !== id);
    else if (kind === "node") card.nodes = (card.nodes || []).filter((x) => x.id !== id);
    else if (kind === "in") card.inputs = (card.inputs || []).filter((x) => x.id !== id);
    else if (kind === "seg") card.segs = (card.segs || []).filter((x) => x.id !== id);
    else if (kind === "sub") {
      const sg = (card.segs || []).find((v) => v.id === id);
      if (sg) sg.subs = (sg.subs || []).filter((v) => v.id !== bits[2]);
    } else if (kind === "cell") card.cells = (card.cells || []).filter((x) => x.id !== id);
    else if (kind === "task") {
      (card.groups || []).forEach((g) => {
        g.tasks = (g.tasks || []).filter((v) => v.id !== id);
      });
    } else if (kind === "grp") {
      card.groups = (card.groups || []).filter((x) => x.id !== id);
    } else card.track = "";
    S.save();
    B.render();
  }

  /* ── 板内连线：选中 / 拉一条新的 ─────────────────── */
  function selectWire(wireEl) {
    const sheetEl = wireEl.closest(".card-sheet");
    if (!sheetEl) return;
    sheetEl.querySelectorAll(".sheet-wire.on").forEach((n) => n.classList.remove("on"));
    const key = wireEl.dataset.wire;
    sheetEl.querySelectorAll('.sheet-wire[data-wire="' + key + '"]').forEach((n) => {
      n.classList.add("on");
    });
  }

  function clearWireSelect() {
    document.querySelectorAll(".sheet-wire.on").forEach((n) => n.classList.remove("on"));
  }

  function beginSheetConnect(card, unit, spEl, e) {
    const host = unit.closest(".pp-body, .dg-body");
    if (!host) return;
    interaction = {
      mode: "sheetConnect",
      card,
      unit,
      host,
      from: unit.dataset.blk,
      side: (spEl && spEl.dataset.sport) || "",
      px: e.clientX,
      py: e.clientY,
      box: host.getBoundingClientRect(),
      moved: false,
      pid: e.pointerId,
    };
  }

  /* 松手点贴着目标块的哪条边 */
  function sideOfPoint(el, cx, cy) {
    if (!el) return "";
    const r = el.getBoundingClientRect();
    const d = {
      l: Math.abs(cx - r.left),
      r: Math.abs(cx - r.right),
      t: Math.abs(cy - r.top),
      b: Math.abs(cy - r.bottom),
    };
    let best = "t";
    let min = Infinity;
    Object.keys(d).forEach((k) => {
      if (d[k] < min) {
        min = d[k];
        best = k;
      }
    });
    return best;
  }

  function applySheetConnect(e) {
    const it = interaction;
    if (!it.moved) {
      if (Math.hypot(e.clientX - it.px, e.clientY - it.py) < 4) return;
      it.moved = true;
      try {
        viewport.setPointerCapture(it.pid);
      } catch (err) {
        /* noop */
      }
    }
    const s = B.getView().scale || 1;
    B.draftWire(
      it.host,
      (it.px - it.box.left) / s,
      (it.py - it.box.top) / s,
      (e.clientX - it.box.left) / s,
      (e.clientY - it.box.top) / s
    );
  }

  function finishSheetConnect(it, e) {
    const hit = document.elementFromPoint(e.clientX, e.clientY);
    const unit = hit && hit.closest ? hit.closest("[data-blk]") : null;
    const jEl = hit && hit.closest ? hit.closest(".dg-junction") : null;
    const to = unit ? unit.dataset.blk : jEl ? "@j" : "";
    if (!to || to === it.from) return;
    const card = it.card;
    card.wires = card.wires || [];
    /* 落在哪个端口就接哪条边；落在块身上就按松手点最近的边 */
    const spHit = hit && hit.closest ? hit.closest(".sp") : null;
    const toSide = spHit && spHit.dataset.sport ? spHit.dataset.sport : sideOfPoint(unit, e.clientX, e.clientY);
    /* 同一对块之间也允许连多条，不再拦重复 */
    const key = it.from + ">" + to;
    /* 拉回的正好是原先删掉的那条默认线：直接恢复，不再叠一条 */
    if ((card.cut || []).indexOf(key) >= 0) {
      card.cut = card.cut.filter((k) => k !== key);
    }
    card.wires.push({
      id: "w_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      from: it.from,
      to: to,
      fromSide: it.side || "",
      toSide: toSide || "",
    });
    S.save();
    B.sheetWires(it.unit.closest(".card"), card);
  }

  /* ── 平移 ─────────────────────────────────────────── */
  function beginPan(e) {
    const v = B.getView();
    interaction = {
      mode: "pan",
      sx: e.clientX,
      sy: e.clientY,
      vx: v.x,
      vy: v.y,
    };
    viewport.classList.add("panning");
  }

  /* ── 卡片拖拽 ─────────────────────────────────────── */
  function beginCardDrag(id, e) {
    const sel = S.state.selection;
    const ids = sel.includes(id) ? sel.slice() : [id];
    const start = B.screenToWorld(e.clientX, e.clientY);
    const items = ids
      .map((cid) => {
        const card = cardById(cid);
        return card ? { card, ox: card.x, oy: card.y } : null;
      })
      .filter(Boolean);
    /* 思考板只是垫底的纸：拖板不再把板上的卡片一起带走，
       想一起搬就先把它们框选起来 */
    snapshot();
    interaction = {
      mode: "cardDrag",
      start,
      items,
      moved: false,
      sx: e.screenX,
      sy: e.screenY,
      pid: e.pointerId,
    };
  }

  function beginGroupDrag(groupId, e) {
    const g = groupById(groupId);
    if (!g) return;
    const start = B.screenToWorld(e.clientX, e.clientY);
    const items = g.memberIds
      .map((cid) => {
        const card = cardById(cid);
        return card ? { card, ox: card.x, oy: card.y } : null;
      })
      .filter(Boolean);
    snapshot();
    interaction = {
      mode: "cardDrag",
      start,
      items,
      moved: false,
      groupId,
      grect: g.rect ? { x: g.rect.x, y: g.rect.y } : null,
    };
  }

  function applyDragMove(world) {
    const it = interaction;
    if (!it || it.mode !== "cardDrag") return;
    const dx = world.x - it.start.x;
    const dy = world.y - it.start.y;
    if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) it.moved = true;
    it.items.forEach(({ card, ox, oy }) => {
      card.x = Math.round(ox + dx);
      card.y = Math.round(oy + dy);
      const el = elOfCard(card.id);
      if (el) {
        el.style.left = card.x + "px";
        el.style.top = card.y + "px";
      }
    });
    /* 分组框是自己的一块区域：整组拖动时它跟着走，卡片缩放时不跟着变 */
    if (it.groupId && it.grect) {
      const g = groupById(it.groupId);
      if (g && g.rect) {
        g.rect.x = Math.round(it.grect.x + dx);
        g.rect.y = Math.round(it.grect.y + dy);
      }
    }
    B.renderGroups();
    B.updateEdges();
  }

  /* ── 缩放卡片 / 分组 ───────────────────────────────── */
  function beginCardRotate(card, el, e) {
    const cx = card.x + (card.w || CARD_W) / 2;
    const cy = card.y + S.cardHeight(card) / 2;
    const p = B.screenToWorld(e.clientX, e.clientY);
    interaction = {
      mode: "cardRotate",
      id: card.id,
      el,
      cx,
      cy,
      a0: Math.atan2(p.y - cy, p.x - cx),
      rot0: card.rot || 0,
    };
  }

  function applyCardRotate(e) {
    const it = interaction;
    const card = cardById(it.id);
    if (!card) return;
    const p = B.screenToWorld(e.clientX, e.clientY);
    const a = Math.atan2(p.y - it.cy, p.x - it.cx);
    let deg = it.rot0 + ((a - it.a0) * 180) / Math.PI;
    /* 靠近 15 度的整倍数时吸一下，方便摆正 */
    const snap = Math.round(deg / 15) * 15;
    if (Math.abs(deg - snap) < 4) deg = snap;
    deg = ((deg % 360) + 360) % 360;
    card.rot = Math.round(deg * 10) / 10;
    it.el.style.transform = "rotate(" + card.rot + "deg)";
    B.renderEdges();
  }

  function beginCardResize(card, el, dir, e) {
    interaction = {
      mode: "cardResize",
      id: card.id,
      el,
      dir,
      sx: e.screenX,
      sy: e.screenY,
      x0: card.x,
      y0: card.y,
      w0: card.w || CARD_W,
      h0: S.cardHeight(card),
      ratio: card.ratio || 1.3333,
      isText: card.type === "text",
      isSticker: !!card.sticker,
      isSheet:
        card.type === "checklist" ||
        card.type === "lesson" ||
        card.type === "logicboard" ||
        card.type === "designboard" ||
        card.type === "pipeline" ||
        card.type === "diagram" ||
        card.type === "ratio" ||
        card.type === "nine" ||
        card.type === "gantt",
    };
    /* 面积占比图：先记下每块和每条要点的位置尺寸，卡片放大缩小的时候等比跟着缩放 */
    if (card.type === "ratio") {
      const body = el.querySelector(".rt-body");
      if (body) {
        interaction.rtBase = {
          w: body.clientWidth,
          h: body.clientHeight,
          blocks: Array.prototype.slice.call(body.querySelectorAll(".rt-block")).map((n) => ({
            key: n.dataset.blk,
            left: n.offsetLeft,
            top: n.offsetTop,
            w: n.offsetWidth,
            h: n.offsetHeight,
            subs: Array.prototype.slice.call(n.querySelectorAll(".rt-sub")).map((s) => ({
              key: s.dataset.blk,
              left: s.offsetLeft,
              top: s.offsetTop,
              w: s.offsetWidth,
              h: s.offsetHeight,
            })),
          })),
        };
      }
    }
  }

  function applyCardResize(e) {
    const it = interaction;
    const card = cardById(it.id);
    if (!card) return;
    const v = B.getView();
    const dx = (e.screenX - it.sx) / v.scale;
    const dy = (e.screenY - it.sy) / v.scale;
    const d = it.dir;
    const hasE = d.indexOf("e") >= 0;
    const hasW = d.indexOf("w") >= 0;
    const hasN = d.indexOf("n") >= 0;
    const hasS = d.indexOf("s") >= 0;

    if (it.isSheet) {
      /* 整理卡：四角等比缩放，左右只改宽，上下只改高 */
      const corner = (hasE || hasW) && (hasN || hasS);
      /* 甘特图要留出任务名列 + 一列时间轴的宽度，太小就挤成一团 */
      const minW = card.type === "gantt" ? 620 : 200;
      const minH = card.type === "gantt" ? 420 : 140;
      let w = it.w0;
      let h = it.h0;
      if (corner) {
        const dw = hasW ? -dx : dx;
        w = Math.max(minW, Math.min(4000, it.w0 + dw));
        const k = w / it.w0;
        h = Math.max(minH, Math.min(4000, it.h0 * k));
      } else if (hasE || hasW) {
        w = Math.max(minW, Math.min(4000, it.w0 + (hasW ? -dx : dx)));
      } else {
        h = Math.max(minH, Math.min(4000, it.h0 + (hasN ? -dy : dy)));
      }
      card.w = Math.round(w);
      card.h = Math.round(h);
      card.x = Math.round(hasW ? it.x0 + (it.w0 - w) : it.x0);
      card.y = Math.round(hasN ? it.y0 + (it.h0 - h) : it.y0);
    } else if (it.isText) {
      /* 文本框：宽、高都能拉，四条边和四个角都算数 */
      let w = it.w0;
      let h = it.h0;
      if (hasE) w = it.w0 + dx;
      else if (hasW) w = it.w0 - dx;
      if (hasS) h = it.h0 + dy;
      else if (hasN) h = it.h0 - dy;
      w = Math.max(46, Math.min(680, w));
      h = Math.max(28, Math.min(900, h));
      card.w = Math.round(w);
      card.h = Math.round(h);
      card.x = Math.round(hasW ? it.x0 + (it.w0 - w) : it.x0);
      card.y = Math.round(hasN ? it.y0 + (it.h0 - h) : it.y0);
    } else if (it.isSticker) {
      /* 贴图：四条边单独拉宽 / 拉高，四角保持等比 */
      const corner = (hasE || hasW) && (hasN || hasS);
      let w = it.w0;
      let h = it.h0;
      if (corner) {
        const dw = hasW ? -dx : dx;
        w = Math.max(40, Math.min(1200, it.w0 + dw));
        const k = w / it.w0;
        h = Math.max(40, Math.min(1200, it.h0 * k));
      } else if (hasE || hasW) {
        w = Math.max(40, Math.min(1200, it.w0 + (hasW ? -dx : dx)));
      } else {
        h = Math.max(40, Math.min(1200, it.h0 + (hasN ? -dy : dy)));
      }
      card.w = Math.round(w);
      card.h = Math.round(h);
      card.x = Math.round(hasW ? it.x0 + (it.w0 - w) : it.x0);
      card.y = Math.round(hasN ? it.y0 + (it.h0 - h) : it.y0);
    } else {
      /* 媒体卡：宽度是唯一自由度，高度跟着封面比例走。
         自己上传的图片没有理由跟视频卡一样压在 560，能放到很大 */
      let delta;
      if (hasE || hasW) {
        delta = hasW ? -dx : dx;
        if (hasN || hasS) {
          const dyW = (hasN ? -dy : dy) / it.ratio;
          if (Math.abs(dyW) > Math.abs(delta)) delta = dyW;
        }
      } else {
        delta = (hasN ? -dy : dy) / it.ratio;
      }
      const maxW = card.type === "image" ? 4000 : 560;
      const w = Math.max(70, Math.min(maxW, it.w0 + delta));
      card.w = Math.round(w);
      if (hasW) card.x = Math.round(it.x0 + (it.w0 - w));
      if (hasN) card.y = Math.round(it.y0 - (S.cardHeight(card) - it.h0));
    }

    const h = S.cardHeight(card);
    it.el.style.width = card.w + "px";
    it.el.style.height = h + "px";
    it.el.style.left = card.x + "px";
    it.el.style.top = card.y + "px";
    const cover = it.el.querySelector(".cover");
    if (cover) {
      cover.style.height =
        Math.max(
          20,
          card.sticker ? h : card.type === "image" ? h - 2 : S.coverHeight(card) - 2
        ) + "px";
    }
    B.renderGroups();
    B.renderEdges();

    /* 面积占比图：块与要点跟着卡片一起等比缩放 */
    if (it.rtBase && it.rtBase.w && it.rtBase.h) {
      const body = it.el.querySelector(".rt-body");
      if (body) {
        const kx = body.clientWidth / it.rtBase.w;
        const ky = body.clientHeight / it.rtBase.h;
        it.rtBase.blocks.forEach((b) => {
          const n = body.querySelector('[data-blk="' + b.key + '"]');
          if (!n) return;
          n.style.left = Math.round(b.left * kx) + "px";
          n.style.top = Math.round(b.top * ky) + "px";
          n.style.width = Math.max(56, Math.round(b.w * kx)) + "px";
          n.style.height = Math.max(44, Math.round(b.h * ky)) + "px";
          b.subs.forEach((sb) => {
            const s = n.querySelector('[data-blk="' + sb.key + '"]');
            if (!s) return;
            s.style.left = Math.round(sb.left * kx) + "px";
            s.style.top = Math.round(sb.top * ky) + "px";
            s.style.width = Math.max(48, Math.round(sb.w * kx)) + "px";
            s.style.height = Math.max(30, Math.round(sb.h * ky)) + "px";
          });
        });
      }
    }
  }

  function beginGroupResize(g, el, dir, e) {
    const r = B.groupBounds(g, S.board());
    if (!r) return;
    interaction = {
      mode: "groupResize",
      id: g.id,
      el,
      dir,
      sx: e.screenX,
      sy: e.screenY,
      x0: r.x,
      y0: r.y,
      w0: r.w,
      h0: r.h,
    };
  }

  function applyGroupResize(e) {
    const it = interaction;
    const g = groupById(it.id);
    if (!g) return;
    const v = B.getView();
    const dx = (e.screenX - it.sx) / v.scale;
    const dy = (e.screenY - it.sy) / v.scale;
    const hasE = it.dir.indexOf("e") >= 0;
    const hasW = it.dir.indexOf("w") >= 0;
    const hasN = it.dir.indexOf("n") >= 0;
    const hasS = it.dir.indexOf("s") >= 0;

    /* 只动框，不动里面的卡片 */
    let x = it.x0;
    let y = it.y0;
    let w = it.w0;
    let h = it.h0;
    if (hasE) w = it.w0 + dx;
    if (hasW) {
      w = it.w0 - dx;
      x = it.x0 + dx;
    }
    if (hasS) h = it.h0 + dy;
    if (hasN) {
      h = it.h0 - dy;
      y = it.y0 + dy;
    }
    w = Math.max(80, w);
    h = Math.max(60, h);
    g.rect = { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
    B.renderGroups();
    B.renderEdges();
  }

  /* ── 连线 ─────────────────────────────────────────── */
  function beginConnect(ref, rect, e, side) {
    const p = B.screenToWorld(e.clientX, e.clientY);
    /* 按在哪个端口就从哪条边出发；万一没取到端口，也按按下的位置就近定一条边，
       这样新画的线永远是「边对边」，不会再退回自动的上/下判断 */
    const s = side || nearestSide(rect, p);
    interaction = { mode: "connect", from: ref, rect, side: s };
    B.setDraft(rect, p.x, p.y, s);
  }

  function finishConnect(e) {
    const target = document.elementFromPoint(e.clientX, e.clientY);
    const scope = target ? target.closest(".card, .group") : null;
    if (scope && scope.dataset.id && scope.dataset.id !== interaction.from.id) {
      const type = scope.classList.contains("group") ? "group" : "card";
      const b2 = b();
      const rect =
        type === "group"
          ? B.groupBounds(b2.groups.find((g) => g.id === scope.dataset.id), b2)
          : B.cardRect(b2.cards.find((c) => c.id === scope.dataset.id));
      const wpt = B.screenToWorld(e.clientX, e.clientY);
      /* 落在哪个端口就接哪条边；落在卡片身上就按松手点离哪条边最近来定，
         这样拖到左/右侧才会真的连在左/右，不会自己改成上/下 */
      const portHit = target ? target.closest(".card-port, .group-port") : null;
      const toSide = portHit && portHit.dataset.side ? portHit.dataset.side : nearestSide(rect, wpt);
      S.addEdge(interaction.from, { type, id: scope.dataset.id }, interaction.side, toSide);
      B.renderEdges();
    }
    B.clearDraft();
  }

  /* 松手位置离哪条边最近，就从哪条边接入 */
  function nearestSide(r, p) {
    if (!r) return "";
    const d = {
      l: Math.abs(p.x - r.x),
      r: Math.abs(p.x - (r.x + r.w)),
      t: Math.abs(p.y - r.y),
      b: Math.abs(p.y - (r.y + r.h)),
    };
    let best = "l";
    let min = Infinity;
    Object.keys(d).forEach((k) => {
      if (d[k] < min) {
        min = d[k];
        best = k;
      }
    });
    return best;
  }

  /* ── 框选 ─────────────────────────────────────────── */
  function beginMarquee(e) {
    const stageRect = stage.getBoundingClientRect();
    interaction = {
      mode: "marquee",
      x0: e.clientX,
      y0: e.clientY,
      stageRect,
      additive: e.shiftKey,
      base: e.shiftKey ? S.state.selection.slice() : [],
    };
    marqueeEl.hidden = false;
  }

  function applyMarquee(e) {
    const it = interaction;
    if (!it || it.mode !== "marquee") return;
    const r = it.stageRect;
    const x1 = Math.min(it.x0, e.clientX) - r.left;
    const y1 = Math.min(it.y0, e.clientY) - r.top;
    const w = Math.abs(e.clientX - it.x0);
    const h = Math.abs(e.clientY - it.y0);
    marqueeEl.style.left = x1 + "px";
    marqueeEl.style.top = y1 + "px";
    marqueeEl.style.width = w + "px";
    marqueeEl.style.height = h + "px";

    const p1 = B.screenToWorld(it.x0, it.y0);
    const p2 = B.screenToWorld(e.clientX, e.clientY);
    const wr = {
      x: Math.min(p1.x, p2.x),
      y: Math.min(p1.y, p2.y),
      w: Math.abs(p2.x - p1.x),
      h: Math.abs(p2.y - p1.y),
    };

    const hits = [];
    b().cards.forEach((c) => {
      const cr = B.cardRect(c);
      if (
        cr.x < wr.x + wr.w &&
        cr.x + cr.w > wr.x &&
        cr.y < wr.y + wr.h &&
        cr.y + cr.h > wr.y
      ) {
        hits.push(c.id);
      }
    });
    const merged = Array.from(new Set(it.base.concat(hits)));
    S.state.selection = merged;
    B.markSelection();
    renderInspector();
  }

  /* ── 指针事件 ─────────────────────────────────────── */
  viewport.addEventListener("pointerdown", (e) => {
    if (ctxMenu.hidden === false) hideCtxMenu();
    if (e.target.isContentEditable) return;

    const middle = e.button === 1;
    const left = e.button === 0;

    if (middle || (left && spaceDown)) {
      e.preventDefault();
      beginPan(e);
      viewport.setPointerCapture(e.pointerId);
      return;
    }
    if (!left) return;

    const rotEl = e.target.closest(".card-rot");
    if (rotEl) {
      const rotCardEl = rotEl.closest(".card");
      const rotCard = cardById(rotCardEl.dataset.id);
      if (rotCard) {
        snapshot();
        beginCardRotate(rotCard, rotCardEl, e);
        viewport.setPointerCapture(e.pointerId);
        e.preventDefault();
        return;
      }
    }

    const rzEl = e.target.closest(".card-rz");
    if (rzEl) {
      const cardEl = rzEl.closest(".card");
      const card = cardById(cardEl.dataset.id);
      if (card) {
        /* 还没选中的卡片：先把这次按下当成「选中」，
           否则贴着边按下去会变成缩放，看起来像拖不动 */
        if (!S.state.selection.includes(card.id)) {
          setSelection([card.id], false);
          return;
        }
        snapshot();
        beginCardResize(card, cardEl, rzEl.dataset.rz, e);
        viewport.setPointerCapture(e.pointerId);
        e.preventDefault();
        return;
      }
    }
    const grzEl = e.target.closest(".group-rz");
    if (grzEl) {
      const gEl = grzEl.closest(".group");
      const g = groupById(gEl.dataset.id);
      if (g) {
        snapshot();
        beginGroupResize(g, gEl, grzEl.dataset.grz, e);
        viewport.setPointerCapture(e.pointerId);
        e.preventDefault();
        return;
      }
    }

    const portEl = e.target.closest(".card-port");
    const groupPortEl = e.target.closest(".group-port");

    if (portEl) {
      const cardEl = portEl.closest(".card");
      const card = cardById(cardEl.dataset.id);
      if (card && !S.state.selection.includes(card.id)) {
        /* 未选中时贴着边按下，先当成选中，避免误触发连线 */
        setSelection([card.id], false);
        return;
      }
      if (card) beginConnect({ type: "card", id: card.id }, B.cardRect(card), e, portEl.dataset.side);
      viewport.setPointerCapture(e.pointerId);
      e.preventDefault();
      return;
    }
    if (groupPortEl) {
      const gEl = groupPortEl.closest(".group");
      const g = groupById(gEl.dataset.id);
      const rect = g ? B.groupBounds(g, b()) : null;
      if (g && rect) beginConnect({ type: "group", id: g.id }, rect, e, groupPortEl.dataset.side);
      viewport.setPointerCapture(e.pointerId);
      e.preventDefault();
      return;
    }

    /* 正在编辑的文字、勾选框和按钮自己处理点击，别被卡片拖拽抢走 */
    if (e.target.isContentEditable) return;
    if (
      e.target.closest &&
      e.target.closest(
        ".ck-box, .ck-add, .ck-del, .ls-thumb," +
          "[data-ckgopen], [data-ckgdel], [data-ckaddgroup], [data-ckgname]," +
          "[data-cktext], [data-ckest], [data-ckwhy]," +
          "[data-ppopt]"
      )
    )
      return;

    /* 板内的连线：点一下就选中它（红一点），右键能删 */
    const wireEl = e.target.closest(".sheet-wire-hit, .sheet-wire");
    if (wireEl && wireEl.dataset.wire) {
      selectWire(wireEl);
      return;
    }
    /* 块的边上的小圆点：从这里拉出一条新连线 */
    const spEl = e.target.closest(".sp");
    if (spEl) {
      const unit = spEl.closest("[data-blk]");
      const sheetEl = unit && unit.closest(".card-sheet");
      const sheet = sheetEl && cardById(sheetEl.dataset.id);
      if (unit && sheet) {
        beginSheetConnect(sheet, unit, spEl, e);
        return;
      }
    }

    /* 甘特图：按住任务条 —— 两端拉长短，中段整体挪 */
    const barEl = e.target.closest ? e.target.closest(".gt-bar") : null;
    if (barEl) {
      const barSheetEl = barEl.closest(".card-sheet");
      const barSheet = barSheetEl && cardById(barSheetEl.dataset.id);
      const rowEl = barEl.closest(".gt-row");
      const trackEl = barEl.closest(".gt-track");
      const tid = rowEl && rowEl.dataset.blk ? String(rowEl.dataset.blk).split(":")[1] : "";
      const barTask = barSheet && tid ? ganttTask(barSheet, tid) : null;
      if (barSheet && barTask && trackEl) {
        if (!S.state.selection.includes(barSheet.id)) setSelection([barSheet.id], false);
        const br = barEl.getBoundingClientRect();
        const local = e.clientX - br.left;
        const side = barEl.classList.contains("ms")
          ? "m"
          : local <= 14
            ? "l"
            : br.width - local <= 14
              ? "r"
              : "m";
        interaction = {
          mode: "ganttBar",
          card: barSheet,
          bar: barEl,
          track: trackEl,
          row: rowEl,
          task: barTask,
          side: side,
          x0: e.clientX,
          start0: Number(barTask.start) || 0,
          len0: Math.max(0.4, Number(barTask.len) || 1),
          moved: false,
          pid: e.pointerId,
        };
        try {
          viewport.setPointerCapture(e.pointerId);
        } catch (err) {
          /* noop */
        }
        e.preventDefault();
        return;
      }
    }

    /* 甘特图：按住红线左右拖，「今天」跟着走 */
    const todayEl = e.target.closest ? e.target.closest(".gt-today") : null;
    if (todayEl) {
      const sheetEl = todayEl.closest(".card-sheet");
      const sheet = sheetEl && cardById(sheetEl.dataset.id);
      const rows = todayEl.closest(".gt-rows");
      if (sheet && rows) {
        if (!S.state.selection.includes(sheet.id)) setSelection([sheet.id], false);
        const box = todayEl.closest(".gt-tline");
        interaction = {
          mode: "ganttToday",
          card: sheet,
          el: todayEl,
          rows,
          box,
          moved: false,
          pid: e.pointerId,
        };
        try {
          viewport.setPointerCapture(e.pointerId);
        } catch (err) {
          /* noop */
        }
        e.preventDefault();
        return;
      }
    }

    /* 面积占比图：块的四角四边手柄，拖它改大小 */
    const brzEl = e.target.closest(".rt-rz");
    if (brzEl) {
      const unit = brzEl.closest("[data-blk]");
      const sheetEl = unit && unit.closest(".card-sheet");
      const sheet = sheetEl && cardById(sheetEl.dataset.id);
      if (unit && sheet) {
        if (!S.state.selection.includes(sheet.id)) setSelection([sheet.id], false);
        beginBlockResize(sheet, unit, brzEl.dataset.rtrz || brzEl.dataset.rtsubrz || "", e);
        try {
          viewport.setPointerCapture(e.pointerId);
        } catch (err) {
          /* noop */
        }
        e.preventDefault();
        return;
      }
    }

    /* 板内的方块 / 胶囊 / 输出框：在板里自由拖，别被卡片拖拽抢走 */
    const blkEl = e.target.closest("[data-blk]");
    if (blkEl) {
      const sheetEl = blkEl.closest(".card-sheet");
      const sheet = sheetEl && cardById(sheetEl.dataset.id);
      if (
        sheet &&
        (sheet.type === "pipeline" || sheet.type === "diagram" || sheet.type === "ratio")
      ) {
        if (!S.state.selection.includes(sheet.id)) setSelection([sheet.id], false);
        beginBlockDrag(sheet, blkEl, e);
        return;
      }
    }

    const cardEl = e.target.closest(".card");
    if (cardEl) {
      if (e.target.closest("a")) return;  // 卡片里的链接交给浏览器，不抢拖拽
      const id = cardEl.dataset.id;
      if (e.shiftKey) {
        setSelection([id], true);
        return;
      }
      if (S.state.selection.includes(id)) {
        beginCardDrag(id, e);
      } else {
        /* 先选中，再拖：按下这一下只负责选中 */
        setSelection([id], false);
      }
      return;
    }

    const groupEl = e.target.closest(".group");
    if (groupEl) {
      const id = groupEl.dataset.id;
      setSelection([id], e.shiftKey);
      beginGroupDrag(id, e);
      viewport.setPointerCapture(e.pointerId);
      return;
    }

    beginMarquee(e);
    clearWireSelect();
    if (!e.shiftKey) clearSelection();
    viewport.setPointerCapture(e.pointerId);
  });

  viewport.addEventListener("pointermove", (e) => {
    if (!interaction) return;
    markInteracting();
    if (interaction.mode === "pan") {
      const v = B.getView();
      v.x = interaction.vx + (e.clientX - interaction.sx);
      v.y = interaction.vy + (e.clientY - interaction.sy);
      B.applyView();
      return;
    }
    if (interaction.mode === "cardDrag") {
      /* 先走 3px 死区：没超过就当没拖，双击编辑才不会被打断 */
      if (!interaction.moved) {
        const dist = Math.hypot(e.screenX - interaction.sx, e.screenY - interaction.sy);
        if (dist < 3) return;
        interaction.moved = true;
        try {
          viewport.setPointerCapture(interaction.pid);
        } catch (err) {
          /* noop */
        }
      }
      applyDragMove(B.screenToWorld(e.clientX, e.clientY));
      hoverSourceZone(e.clientX, e.clientY);
      return;
    }
    if (interaction.mode === "blockDrag") {
      applyBlockDrag(e);
      return;
    }
    if (interaction.mode === "blockResize") {
      applyBlockResize(e);
      return;
    }
    if (interaction.mode === "ganttToday") {
      applyGanttToday(e);
      return;
    }
    if (interaction.mode === "ganttBar") {
      applyGanttBar(e);
      return;
    }
    if (interaction.mode === "sheetConnect") {
      applySheetConnect(e);
      return;
    }
    if (interaction.mode === "marquee") {
      applyMarquee(e);
      return;
    }
    if (interaction.mode === "connect") {
      const w = B.screenToWorld(e.clientX, e.clientY);
      B.setDraft(interaction.rect, w.x, w.y, interaction.side);
      return;
    }
    if (interaction.mode === "cardResize") {
      applyCardResize(e);
      return;
    }
    if (interaction.mode === "cardRotate") {
      applyCardRotate(e);
      return;
    }
    if (interaction.mode === "groupResize") {
      applyGroupResize(e);
    }
  });

  /* 卡片被拖出分组范围：自动解绑，不再被分组拖着走 */
  function detachDraggedCards(it) {
    const cur = b();
    const moved = it.items.map((n) => n.card.id);
    cur.groups.forEach((g) => {
      const gb = B.groupBounds(g, cur);
      if (!gb) return;
      moved.forEach((cid) => {
        if (!g.memberIds.includes(cid)) return;
        const card = cur.cards.find((c) => c.id === cid);
        if (!card) return;
        const r = B.cardRect(card);
        const inside =
          r.x + r.w > gb.x &&
          r.x < gb.x + gb.w &&
          r.y + r.h > gb.y &&
          r.y < gb.y + gb.h;
        if (!inside) g.memberIds = g.memberIds.filter((id) => id !== cid);
      });
    });
    cur.groups = cur.groups.filter((g) => g.memberIds.length > 0);
  }

  function endInteraction(e) {
    if (!interaction) return;
    const it = interaction;

    if (it.mode === "pan") {
      const v = B.getView();
      b().view = { x: v.x, y: v.y, scale: v.scale };
      S.save();
      viewport.classList.remove("panning");
    } else if (it.mode === "cardDrag") {
      if (!dropIntoSources(it, e)) {
        if (it.moved) detachDraggedCards(it);
        S.save();
      }
    } else if (it.mode === "connect") {
      finishConnect(e);
      S.save();
    } else if (it.mode === "marquee") {
      marqueeEl.hidden = true;
    } else if (it.mode === "blockDrag") {
      if (it.moved) saveBlockPos(it);
    } else if (it.mode === "blockResize") {
      if (it.moved) saveBlockSize(it);
      else if (it.unit && it.unit.classList) it.unit.classList.remove("be-resizing");
    } else if (it.mode === "ganttToday") {
      S.save();
    } else if (it.mode === "ganttBar") {
      if (it.bar) it.bar.classList.remove("dragging");
      if (it.tip && it.tip.parentNode) it.tip.parentNode.removeChild(it.tip);
      it.tip = null;
      if (it.moved) S.save();
    } else if (it.mode === "sheetConnect") {
      B.clearDraftWire(it.host);
      if (it.moved) finishSheetConnect(it, e);
    } else if (it.mode === "cardResize" || it.mode === "groupResize") {
      if (it.mode === "cardResize" && it.rtBase) {
        const card = cardById(it.id);
        if (card) {
          ratioPersistRects(card, it.el);
          const host = it.el.querySelector(".rt-body");
          if (host) ratioSyncPct(card, host);
        }
      }
      S.save();
      B.render();
      renderSidebars();
    } else if (it.mode === "cardRotate") {
      S.save();
      B.render();
    }
    interaction = null;
    try {
      viewport.releasePointerCapture(e.pointerId);
    } catch (err) {
      /* noop */
    }
  }

  viewport.addEventListener("pointerup", endInteraction);
  viewport.addEventListener("pointercancel", endInteraction);

  /* ── 交互降载：大量卡片时别同时重绘 ─────────────── */
  let interactTimer = 0;
  function markInteracting() {
    if (!viewport.classList.contains("is-interacting")) {
      viewport.classList.add("is-interacting");
    }
    clearTimeout(interactTimer);
    interactTimer = setTimeout(() => {
      viewport.classList.remove("is-interacting");
    }, 220);
  }

  /* 缩放/平移时别每滚一格就写一次本地存储，攒到停下来再写 */
  let viewSaveTimer = 0;
  function saveViewSoon() {
    const v = B.getView();
    b().view = { x: v.x, y: v.y, scale: v.scale };
    clearTimeout(viewSaveTimer);
    viewSaveTimer = setTimeout(() => S.save(), 320);
  }

  /* ── 滚轮：缩放 / 平移 ───────────────────────────── */
  viewport.addEventListener(
    "wheel",
    (e) => {
      // 指针落在能滚的文字区里，就让浏览器自己滚，不要缩放/平移
      const scroller = e.target.closest
        ? e.target.closest(".meta, .card-text, .text-body, .sheet-body")
        : null;
      if (scroller && scroller.scrollHeight - scroller.clientHeight > 1) return;

      markInteracting();
      // 阻止浏览器缩放与页面滚动
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) {
        const factor = Math.exp(-e.deltaY * 0.0015);
        B.zoomAt(e.clientX, e.clientY, factor);
        saveViewSoon();
        return;
      }
      const v = B.getView();
      if (e.shiftKey) {
        v.x -= e.deltaY;
      } else {
        v.y -= e.deltaY;
        v.x -= e.deltaX;
      }
      B.applyView();
      saveViewSoon();
    },
    { passive: false }
  );

  /* ── 整理卡：行内编辑、增删、拖入来源 ─────────────── */
  function newItemId() {
    return "it_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }

  function sheetCardOf(node) {
    const wrap = node && node.closest ? node.closest(".card-sheet") : null;
    return wrap ? cardById(wrap.dataset.id) : null;
  }

  /* 重建卡片后，把光标直接落到新加的那一项上 */
  function focusItem(card, sel) {
    const el = elOfCard(card.id);
    const node = el ? el.querySelector(sel) : null;
    if (!node) return;
    node.setAttribute("contenteditable", "true");
    node.classList.add("live-edit");
    setTimeout(() => node.focus(), 40);
  }

  /* 行动清单现在是分层结构，事项要跨层找 */
  function ckFind(card, id) {
    const gs = S.sheetGroups(card);
    for (let i = 0; i < gs.length; i++) {
      const it = (gs[i].items || []).find((x) => x.id === id);
      if (it) return it;
    }
    return null;
  }

  /* 整理卡的标题：右键工具条上的「重命名」直接在原位编辑 */
  function renameCard(id) {
    const card = cardById(id);
    const el = elOfCard(id);
    if (!card || !el) return;
    const sel2 =
      card.type === "logicboard" ||
      card.type === "designboard" ||
      card.type === "pipeline" ||
      card.type === "diagram" ||
      card.type === "ratio" ||
      card.type === "nine"
        ? "[data-lbtitle]"
        : card.type === "checklist"
          ? "[data-ckproject]"
          : card.type === "lesson"
            ? "[data-sheettitle]"
            : "";
    const t = sel2 ? el.querySelector(sel2) : null;
    if (!t) return;
    t.setAttribute("contenteditable", "true");
    t.classList.add("live-edit");
    setTimeout(() => {
      if (t.getAttribute("contenteditable") !== "true") return;
      t.focus();
      const range = document.createRange();
      range.selectNodeContents(t);
      const s = window.getSelection();
      s.removeAllRanges();
      s.addRange(range);
    }, 40);
  }

  /* 分组名改为原地编辑，不再弹窗；左侧列表和画布各自在自己身上改 */
  function editGroupNameInline(id, where) {
    const root =
      where === "panel"
        ? document.querySelector("#groupNav")
        : B.els.layerGroups;
    const el = root ? root.querySelector('[data-gname="' + id + '"]') : null;
    if (!el) return;
    el.setAttribute("contenteditable", "true");
    el.classList.add("live-edit");
    /* 等这一轮指针事件走完再聚焦，否则刚点完就被后续事件顶掉 */
    setTimeout(() => {
      if (el.getAttribute("contenteditable") !== "true") return;
      el.focus();
      const range = document.createRange();
      range.selectNodeContents(el);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    }, 40);
    return el;
  }

  /* 结构变了（加行、删行、换来源）才整卡重建；只改文字就原地更新 */
  function refreshSheet(card) {
    const old = elOfCard(card.id);
    if (!old) return;
    const next = B.cardEl(card, card.order);
    old.replaceWith(next);
    B.markSelection();
    /* 板内的块是自由摆放的，重建完要重排一次并重画箭头 */
    if (card.type === "pipeline" || card.type === "diagram" || card.type === "ratio")
      B.layoutSheet(next, card);
  }

  function updateSheetFoot(card) {
    const el = elOfCard(card.id);
    const foot = el ? el.querySelector(".sheet-foot") : null;
    if (foot) foot.textContent = B.sheetFoot(card);
  }

  /* 双击才进入编辑：单击保持拖动卡片 */
  stage.addEventListener("dblclick", (e) => {
    const t = e.target.closest
      ? e.target.closest(
          "[data-cktext],[data-ckest],[data-ckwhy],[data-ckgname],[data-ckproject],[data-lsitem],[data-lspremise]" +
            ",[data-sheettitle],[data-lbtitle],[data-lbproject],[data-ckproject],[data-ckgname],[data-gname],[data-dfield]" +
            ",[data-ppstage],[data-ppnote],[data-ppout],[data-ppin],[data-pptrack]" +
            ",[data-dgnode],[data-dgout],[data-dglegend],[data-dgin]" +
            ",[data-rtname]" +
            ",[data-nvtitle],[data-nvtext],[data-nvtail]" +
            ",[data-gptask],[data-gpgroup],[data-gpday],[data-gpperiod]"
        )
      : null;
    if (!t) return;
    e.stopPropagation();
    t.setAttribute("contenteditable", "true");
    t.classList.add("live-edit");
    t.focus();
    const range = document.createRange();
    range.selectNodeContents(t);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  });

  stage.addEventListener("click", (e) => {
    const t = e.target;
    if (!t.closest) return;

    /* 项目名称改成双击编辑，单击留给选中和拖动 */

    const box = t.closest("[data-ckdone]");
    if (box) {
      const card = sheetCardOf(box);
      const it = card && ckFind(card, box.dataset.ckdone);
      if (!it) return;
      snapshot();
      it.done = !it.done;
      const row = box.closest(".ck-row");
      if (row) row.classList.toggle("done", it.done);
      box.classList.toggle("on", it.done);
      S.save();
      updateSheetFoot(card);
      return;
    }

    const ckOpen = t.closest("[data-ckgopen]");
    if (ckOpen) {
      const card = sheetCardOf(ckOpen);
      if (!card) return;
      const g = S.sheetGroups(card).find((x) => x.id === ckOpen.dataset.ckgopen);
      if (!g) return;
      g.open = g.open === false;
      S.save();
      refreshSheet(card);
      return;
    }

    const ckGroupAdd = t.closest("[data-ckaddgroup]");
    if (ckGroupAdd) {
      const card = sheetCardOf(ckGroupAdd);
      if (!card) return;
      const gs = S.sheetGroups(card);
      const g = {
        id: newItemId(),
        name: "新层级",
        open: true,
        items: [{ id: newItemId(), text: "", est: "", why: "", done: false }],
      };
      snapshot();
      gs.push(g);
      S.save();
      refreshSheet(card);
      const el = elOfCard(card.id);
      const nameEl = el ? el.querySelector('[data-ckgname="' + g.id + '"]') : null;
      if (nameEl) {
        nameEl.setAttribute("contenteditable", "true");
        nameEl.classList.add("live-edit");
        setTimeout(() => nameEl.focus(), 40);
      }
      return;
    }

    const ckGroupDel = t.closest("[data-ckgdel]");
    if (ckGroupDel) {
      const card = sheetCardOf(ckGroupDel);
      if (!card) return;
      const gs = S.sheetGroups(card);
      if (gs.length <= 1) return;
      snapshot();
      card.groups = gs.filter((x) => x.id !== ckGroupDel.dataset.ckgdel);
      S.save();
      refreshSheet(card);
      return;
    }

    const ckAdd = t.closest("[data-ckadd]");
    if (ckAdd) {
      const card = sheetCardOf(ckAdd);
      if (!card) return;
      const g = S.sheetGroups(card).find((x) => x.id === ckAdd.dataset.ckadd);
      if (!g) return;
      g.items = g.items || [];
      const item = { id: newItemId(), text: "", est: "", why: "", done: false };
      snapshot();
      g.items.push(item);
      S.save();
      refreshSheet(card);
      const el = elOfCard(card.id);
      const input = el ? el.querySelector('[data-cktext="' + item.id + '"]') : null;
      if (input) input.focus();
      return;
    }

    const ckDel = t.closest("[data-ckdel]");
    if (ckDel) {
      const card = sheetCardOf(ckDel);
      if (!card) return;
      snapshot();
      S.sheetGroups(card).forEach((g) => {
        g.items = (g.items || []).filter((x) => x.id !== ckDel.dataset.ckdel);
      });
      S.save();
      refreshSheet(card);
      return;
    }

    /* 管线拆解板：标可选 */
    const ppOpt = t.closest("[data-ppopt]");
    if (ppOpt) {
      const card = sheetCardOf(ppOpt);
      if (!card) return;
      const st = (card.stages || []).find((x) => x.id === ppOpt.dataset.ppopt);
      if (!st) return;
      st.optional = !st.optional;
      S.save();
      refreshSheet(card);
      return;
    }

    /* 结构框图卡：节点靠右键删，这里不再有按钮 */

    /* 点来源缩略图：选中那条视频并把视野移过去 */
    const goto = t.closest("[data-goto]");
    if (goto) {
      const c = cardById(goto.dataset.goto);
      if (!c) return;
      setSelection([c.id], false);
      const r = B.cardRect(c);
      const vp = B.viewportSize();
      const scale = Math.min(1, B.getView().scale);
      B.setView({
        x: vp.w / 2 - (r.x + r.w / 2) * scale,
        y: vp.h / 2 - (r.y + r.h / 2) * scale,
        scale,
      });
    }
  });

  /* 编辑完成时写回数据模型；左侧面板也在 document 里，所以挂在这一层 */
  document.addEventListener("focusout", (e) => {
    const t = e.target;
    if (!t || !t.isContentEditable) return;
    const d0 = t.dataset;
    if (d0.gname) {
      const g = groupById(d0.gname);
      const gtxt = String(t.textContent || "").replace(/\u00a0/g, " ").trim();
      t.setAttribute("contenteditable", "false");
      t.classList.remove("live-edit");
      if (g && gtxt && gtxt !== g.name) {
        snapshot();
        g.name = gtxt;
        S.save();
        B.renderGroups();
        renderSidebars();
      } else if (g) {
        t.textContent = g.name || "未命名分组";
      }
      return;
    }
    const card = sheetCardOf(t);
    if (!card) {
      t.setAttribute("contenteditable", "false");
      t.classList.remove("live-edit");
      return;
    }
    const d = t.dataset;
    const raw = d.ckwhy || d.dfield ? t.innerText : t.textContent;
    const text = String(raw || "").replace(/\u00a0/g, " ").trim();
    t.setAttribute("contenteditable", "false");
    t.classList.remove("live-edit");

    if (d.lbtitle) {
      const dfn = thinkType(card.type);
      card.title = text || (dfn ? dfn.name : "未命名");
      if (t.textContent !== card.title) t.textContent = card.title;
      S.save();
      /* 右栏列表里的黑字就是这个标题，改完立刻同步 */
      renderThinkList(b());
      return;
    }
    if (d.lbproject) {
      card.project = text;
      S.save();
      return;
    }
    if (d.sheettitle) {
      card.title = text || "未命名";
      if (t.textContent !== card.title) t.textContent = card.title;
      S.save();
      renderThinkList(b());
      return;
    }
    if (d.dfield) {
      card.fields = card.fields || {};
      const key = String(d.dfield);
      if (key.indexOf("cap.") === 0) {
        card.fields.cap = card.fields.cap || {};
        card.fields.cap[key.slice(4)] = text;
      } else {
        card.fields[key] = text;
      }
      S.save();
      updateSheetFoot(card);
      return;
    }
    if (d.gtname || d.gtgroupname) {
      return;
    }
    /* 管线拆解板：输出、输入芯片、旁路标签、工序名与注记 */
    if (d.ppout) {
      card.output = text;
      S.save();
      return;
    }
    if (d.pptrack) {
      card.track = text;
      S.save();
      return;
    }
    if (d.ppstage) {
      const st = (card.stages || []).find((x) => x.id === d.ppstage);
      if (st) {
        if (text) st.name = text;
        else t.textContent = st.name || "阶段";
      }
      S.save();
      return;
    }
    if (d.ppnote) {
      const st = (card.stages || []).find((x) => x.id === d.ppnote);
      if (st) st.note = text;
      S.save();
      return;
    }
    if (d.ppin) {
      const it = (card.inputs || []).find((x) => x.id === d.ppin);
      if (it) {
        if (text) it.name = text;
        else t.textContent = it.name || "输入";
      }
      S.save();
      return;
    }
    /* 结构框图卡：输出、节点名、图例、输入芯片 */
    if (d.dgout) {
      card.output = text;
      S.save();
      return;
    }
    if (d.dglegend) {
      card.legend = text;
      S.save();
      return;
    }
    if (d.dgnode) {
      const nd = (card.nodes || []).find((x) => x.id === d.dgnode);
      if (nd) {
        if (text) nd.name = text;
        else t.textContent = nd.name || "节点";
      }
      S.save();
      return;
    }
    if (d.dgin) {
      const it = (card.inputs || []).find((x) => x.id === d.dgin);
      if (it) {
        if (text) it.name = text;
        else t.textContent = it.name || "输入";
      }
      S.save();
      return;
    }
    /* 面积占比图：分段名 / 要点名（要点写成「段id:要点id」） */
    if (d.rtname) {
      const bits = String(d.rtname).split(":");
      if (bits.length > 1) {
        const sg = (card.segs || []).find((x) => x.id === bits[0]);
        const sb = sg && (sg.subs || []).find((x) => x.id === bits[1]);
        if (sb) {
          if (text) sb.name = text;
          else t.textContent = sb.name || "要点";
        }
      } else {
        const sg = (card.segs || []).find((x) => x.id === d.rtname);
        if (sg) {
          if (text) sg.name = text;
          else t.textContent = sg.name || "分段";
        }
      }
      S.save();
      updateSheetFoot(card);
      return;
    }
    /* 九格爆款拆解：格标题、格内容、结尾两条 */
    if (d.nvtitle) {
      const cl = (card.cells || []).find((x) => x.id === d.nvtitle);
      if (cl) {
        if (text) cl.title = text;
        else t.textContent = cl.title || "一格";
      }
      S.save();
      return;
    }
    if (d.nvtext) {
      const cl = (card.cells || []).find((x) => x.id === d.nvtext);
      if (cl) cl.text = text;
      S.save();
      return;
    }
    if (d.nvtail) {
      if (d.nvtail === "cta") card.cta = text;
      else card.reuse = text;
      S.save();
      return;
    }
    /* 甘特图：任务名 / 分组名 / 日名 / 周期名 */
    if (d.gptask) {
      let hit = null;
      (card.groups || []).forEach((g) => {
        const t2 = (g.tasks || []).find((x) => x.id === d.gptask);
        if (t2) hit = t2;
      });
      if (hit) {
        if (text) hit.name = text;
        else t.textContent = hit.name || "任务";
      }
      S.save();
      return;
    }
    if (d.gpgroup) {
      const g = (card.groups || []).find((x) => x.id === d.gpgroup);
      if (g) {
        if (text) g.name = text;
        else t.textContent = g.name || "分组";
      }
      S.save();
      return;
    }
    if (d.gpday != null && d.gpday !== "") {
      const i = Number(d.gpday);
      card.days = card.days || [];
      if (card.days[i] != null) {
        if (text) card.days[i] = text;
        else t.textContent = card.days[i];
      }
      S.save();
      updateSheetFoot(card);
      return;
    }
    if (d.gpperiod) {
      const p = (card.periods || []).find((x) => x.id === d.gpperiod);
      if (p) {
        if (text) p.name = text;
        else t.textContent = p.name || "周期";
      }
      S.save();
      return;
    }
    if (d.lspremise) {
      card.premise = text;
      S.save();
      return;
    }
    if (d.ckproject) {
      card.project = text;
      S.save();
      return;
    }
    if (d.ckgname) {
      const g = S.sheetGroups(card).find((x) => x.id === d.ckgname);
      if (g) {
        snapshot();
        if (text) g.name = text;
        else t.textContent = g.name || "新层级";
        S.save();
      }
      return;
    }
    if (d.cktext) {
      const it = ckFind(card, d.cktext);
      if (it && it.text !== text) {
        snapshot();
        it.text = text;
      }
      S.save();
      return;
    }
    if (d.ckest) {
      const it = ckFind(card, d.ckest);
      if (it) it.est = text;
      S.save();
      updateSheetFoot(card);
      refreshSheet(card);
      return;
    }
    if (d.ckwhy) {
      const it = ckFind(card, d.ckwhy);
      if (it) it.why = text;
      S.save();
      return;
    }
    if (d.lsitem) {
      const bits = String(d.lsitem).split(":");
      const key = bits[0] === "bad" ? "bads" : "goods";
      const it = (card[key] || []).find((x) => x.id === bits[1]);
      if (it) it.text = text;
      S.save();
    }
  });

  /* 单行文字：回车就结束编辑，不塞换行符 */
  stage.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || !e.target.isContentEditable) return;
    if (e.target.dataset.ckwhy || e.target.dataset.dfield) return;
    e.preventDefault();
    e.target.blur();
  });

  /* 拖动视频卡经过经验卡的来源区时，给个落点提示 */
  function hoverSourceZone(cx, cy) {
    const hit = document.elementFromPoint(cx, cy);
    const zone = hit && hit.closest ? hit.closest("[data-lsdrop]") : null;
    document.querySelectorAll(".ls-src.drop-hot").forEach((n) => {
      if (n !== zone) n.classList.remove("drop-hot");
    });
    if (zone) zone.classList.add("drop-hot");
  }

  /* 松手落在来源区里：记下这条视频，卡片退回原位 */
  function dropIntoSources(it, e) {
    const hit = document.elementFromPoint(e.clientX, e.clientY);
    const zone = hit && hit.closest ? hit.closest("[data-lsdrop]") : null;
    document.querySelectorAll(".ls-src.drop-hot").forEach((n) => n.classList.remove("drop-hot"));
    if (!zone || !it.items.length) return false;
    const wrap = zone.closest(".card-sheet");
    const target = wrap ? cardById(wrap.dataset.id) : null;
    const src = it.items[0].card;
    if (!target || !src || src.id === target.id || src.type !== "video") return false;
    target.sources = target.sources || [];
    if (!target.sources.includes(src.id)) target.sources.push(src.id);
    it.items.forEach(({ card, ox, oy }) => {
      card.x = ox;
      card.y = oy;
    });
    S.save();
    B.render();
    return true;
  }

  /* ── 键盘 ─────────────────────────────────────────── */
  window.addEventListener("keydown", (e) => {
    if (
      e.target.isContentEditable ||
      e.target.tagName === "INPUT" ||
      e.target.tagName === "TEXTAREA"
    )
      return;

    if (e.code === "Space" && !spaceDown) {
      spaceDown = true;
      viewport.classList.add("space-ready");
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
      e.preventDefault();
      redo();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "c") {
      e.preventDefault();
      copySelection();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "v") {
      e.preventDefault();
      pasteCards();
      return;
    }
    if (e.key.toLowerCase() === "g") {
      groupSelection();
      return;
    }
    if (e.key === "Delete" || e.key === "Backspace") {
      deleteSelection();
      return;
    }
    if (e.key === "Escape") {
      clearSelection();
      hideCtxMenu();
    }
  });

  window.addEventListener("keyup", (e) => {
    if (e.code === "Space") {
      spaceDown = false;
      viewport.classList.remove("space-ready");
    }
  });

  /* ── 分组 ─────────────────────────────────────────── */
  function groupSelection() {
    const ids = S.state.selection.filter((id) => cardById(id));
    if (ids.length < 1) return;
    snapshot();
    const g = S.groupCards(ids);
    if (g) {
      setSelection([g.id], false);
      B.render();
      renderSidebars();
    }
  }

  function deleteSelection() {
    const sel = S.state.selection;
    if (!sel.length) return;
    snapshot();
    const cardIds = sel.filter((id) => cardById(id));
    const groupIds = sel.filter((id) => groupById(id));
    if (groupIds.length) S.removeGroups(groupIds);
    if (cardIds.length) S.removeCards(cardIds);
    S.state.selection = [];
    B.render();
    renderSidebars();
    renderInspector();
  }

  /* ── 展开 / 收起长标题、长正文 ─────────────────────── */
  viewport.addEventListener(
    "pointerdown",
    (e) => {
      const more = e.target.closest(".card-more");
      if (!more) return;
      e.stopPropagation();
      e.preventDefault();
      const cardEl = more.closest(".card");
      const card = cardById(cardEl.dataset.id);
      const open = cardEl.classList.toggle("expanded");
      more.classList.toggle("open", open);
      if (card) {
        /* 卡片高度是写死的，展开时把差出来的那点高度补进模型 */
        const meta = cardEl.querySelector(".meta");
        if (open && meta) {
          const need = meta.scrollHeight - meta.clientHeight;
          if (need > 0) card.h = S.cardHeight(card) + need;
        } else if (!open && card.type !== "text") {
          card.h = 0;
        }
        cardEl.style.height = S.cardHeight(card) + "px";
        S.save();
        B.renderGroups();
        B.renderEdges();
        renderSidebars();
      }
    },
    true
  );

  /* ── 双击编辑文本卡 ───────────────────────────────── */
  function startInlineEdit(el, cardEl, apply) {
    cardEl.classList.add("editing");
    if (el.classList.contains("text-body")) cardEl.classList.add("editing-paper");
    el.setAttribute("contenteditable", "true");
    el.focus({ preventScroll: true });
    const r = document.createRange();
    r.selectNodeContents(el);
    r.collapse(false);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(r);

    const onKey = (ev) => {
      if (ev.key === "Escape") el.blur();
      ev.stopPropagation();
    };
    let closed = false;
    const done = () => {
      if (closed) return;
      closed = true;
      el.removeAttribute("contenteditable");
      cardEl.classList.remove("editing");
      cardEl.classList.remove("editing-paper");
      apply(el.innerText.trim());
      S.save();
      el.removeEventListener("blur", done);
      el.removeEventListener("keydown", onKey);
      if (activeEdit && activeEdit.el === el) activeEdit = null;
    };
    el.addEventListener("blur", done);
    el.addEventListener("keydown", onKey);
    activeEdit = { el: el, done: done };
  }

  /* 按下别处（缩放柄、卡片、菜单…）时先把正在编辑的文字落库。
     这些按下会 preventDefault，浏览器的 blur 不触发，不主动收尾就会丢字。 */
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (!activeEdit) return;
      if (activeEdit.el.contains(e.target)) return;
      activeEdit.done();
    },
    true
  );

  viewport.addEventListener("dblclick", (e) => {
    const probe = document.elementFromPoint(e.clientX, e.clientY);
    const hit = probe && probe.closest ? probe : e.target;
    const titleEl = hit.closest(".card-title");
    if (titleEl) {
      snapshot();
      const cardEl2 = titleEl.closest(".card");
      startInlineEdit(titleEl, cardEl2, (val) => {
        const card = cardById(cardEl2.dataset.id);
        if (card) card.title = val || "未命名收藏";
      });
      return;
    }
    const textBody = hit.closest(".text-body");
    if (textBody) {
      snapshot();
      const cardEl = textBody.closest(".card");
      startInlineEdit(textBody, cardEl, (val) => {
        const card = cardById(cardEl.dataset.id);
        if (card) card.text = val || "空文本";
        if (cardEl.scrollTop) cardEl.scrollTop = 0;
      });
      return;
    }
    const metaEl = hit.closest(".meta");
    if (metaEl) {
      const cardEl3 = metaEl.closest(".card");
      const t = metaEl.querySelector(".card-title");
      if (t && cardEl3) {
        snapshot();
        startInlineEdit(t, cardEl3, (val) => {
          const card = cardById(cardEl3.dataset.id);
          if (card) card.title = val || "未命名收藏";
        });
        return;
      }
    }
    const tag = hit.closest(".group-tag");
    if (tag) {
      const gEl = tag.closest(".group");
      const g = groupById(gEl.dataset.id);
      if (!g) return;
      editGroupNameInline(g.id);
    }
  });

  /* ── 右键菜单 ─────────────────────────────────────── */
  let ctxWorld = { x: 0, y: 0 };

  stage.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    /* 板内的连线：右键直接给删除菜单 */
    const wEl = e.target.closest ? e.target.closest("[data-wire]") : null;
    const wSheet = wEl ? wEl.closest(".card-sheet") : null;
    if (wSheet && wEl.dataset.wire) {
      showWireMenu(e.clientX, e.clientY, wSheet.dataset.id, wEl.dataset.wire);
      return;
    }
    /* 面积占比图的要点区（没压在小框上）：右键加一条要点 */
    const subEl = e.target.closest ? e.target.closest(".rt-sub") : null;
    if (!subEl) {
      const subsBox = e.target.closest ? e.target.closest(".rt-subs") : null;
      const subsSheet = subsBox ? subsBox.closest(".card-sheet") : null;
      if (subsSheet) {
        const segEl = subsBox.closest(".rt-block");
        const segKey = segEl ? String(segEl.dataset.blk || "").split(":")[1] : "";
        showSubMenu(e.clientX, e.clientY, subsSheet.dataset.id, segKey);
        return;
      }
    }
    /* 板内块：右键只删这一块，不碰整块板 */
    const blk = e.target.closest ? e.target.closest("[data-blk]") : null;
    const blkSheet = blk ? blk.closest(".card-sheet") : null;
    if (blkSheet && blk.dataset.blk && blk.dataset.blk !== "out") {
      const bits = String(blk.dataset.blk).split(":");
      if (bits[0] === "grp") {
        showGanttGroupMenu(e.clientX, e.clientY, blkSheet.dataset.id, bits[1]);
        return;
      }
      if (bits[0] === "task") {
        showGanttTaskMenu(e.clientX, e.clientY, blkSheet.dataset.id, bits[1]);
        return;
      }
      showBlockMenu(e.clientX, e.clientY, blkSheet.dataset.id, blk.dataset.blk);
      return;
    }
    /* 甘特图的周期条 / 日列：加周期、加一天、删周期 */
    const perEl = e.target.closest ? e.target.closest("[data-gpperiod]") : null;
    if (perEl) {
      const s = perEl.closest(".card-sheet");
      if (s) {
        showGanttPeriodMenu(e.clientX, e.clientY, s.dataset.id, perEl.dataset.gpperiod);
        return;
      }
    }
    const dayEl = e.target.closest ? e.target.closest("[data-gpday]") : null;
    if (dayEl) {
      const s = dayEl.closest(".card-sheet");
      const card = s && cardById(s.dataset.id);
      if (card) {
        const pid = ganttPeriodOfDay(card, Number(dayEl.dataset.gpday));
        showGanttDayMenu(e.clientX, e.clientY, card.id, pid);
        return;
      }
    }
    /* 他人案例分析板：要点行 / 来源缩略图，右键只删这一条 */
    const lsRow = e.target.closest ? e.target.closest("[data-lsrow]") : null;
    if (lsRow) {
      const s = lsRow.closest(".card-sheet");
      if (s) {
        showLessonItemMenu(e.clientX, e.clientY, s.dataset.id, lsRow.dataset.lsrow);
        return;
      }
    }
    const lsSrc = e.target.closest ? e.target.closest("[data-lssrc]") : null;
    if (lsSrc) {
      const s = lsSrc.closest(".card-sheet");
      if (s) {
        showLessonSrcMenu(e.clientX, e.clientY, s.dataset.id, lsSrc.dataset.lssrc);
        return;
      }
    }
    /* 板内空白：右键出「加一块 / 加输入」 */
    const body = e.target.closest
      ? e.target.closest(".pp-body, .dg-body, .rt-body, .nv-body, .gt-body, .gt-rows, .ls-body")
      : null;
    const bodySheet = body ? body.closest(".card-sheet") : null;
    if (bodySheet) {
      showSheetMenu(e.clientX, e.clientY, bodySheet.dataset.id);
      return;
    }
    ctxWorld = B.screenToWorld(e.clientX, e.clientY);
    showCtxMenu(e.clientX, e.clientY);
  });

  function placeMenu(cx, cy) {
    ctxMenu.hidden = false;
    const rect = ctxMenu.getBoundingClientRect();
    ctxMenu.style.left = Math.min(cx, window.innerWidth - rect.width - 8) + "px";
    ctxMenu.style.top = Math.min(cy, window.innerHeight - rect.height - 8) + "px";
  }

  function showBlockMenu(cx, cy, cardId, key) {
    floatBarPinned = false;
    floatBar.hidden = true;
    ctxMenu.dataset.sheetcard = cardId;
    ctxMenu.dataset.blockkey = key;
    ctxMenu.innerHTML =
      '<div class="ctx-item danger" data-press="standard" data-act="delblock">删除</div>';
    placeMenu(cx, cy);
  }

  /* 他人案例分析板：一条做法 / 一条坑的右键菜单 */
  function showLessonItemMenu(cx, cy, cardId, key) {
    floatBarPinned = false;
    floatBar.hidden = true;
    ctxMenu.dataset.sheetcard = cardId;
    ctxMenu.dataset.lskey = key;
    ctxMenu.innerHTML =
      '<div class="ctx-item danger" data-press="standard" data-act="lsdel">删除这一条</div>';
    placeMenu(cx, cy);
  }

  /* 他人案例分析板：来源缩略图的右键菜单 */
  function showLessonSrcMenu(cx, cy, cardId, srcId) {
    floatBarPinned = false;
    floatBar.hidden = true;
    ctxMenu.dataset.sheetcard = cardId;
    ctxMenu.dataset.lssrc = srcId;
    ctxMenu.innerHTML =
      '<div class="ctx-item danger" data-press="standard" data-act="lsunlink">移除这个来源</div>';
    placeMenu(cx, cy);
  }

  /* 甘特图：团队带的右键菜单 */
  function showGanttGroupMenu(cx, cy, cardId, gid) {
    floatBarPinned = false;
    floatBar.hidden = true;
    ctxMenu.dataset.sheetcard = cardId;
    ctxMenu.dataset.blockkey = "grp:" + gid;
    ctxMenu.innerHTML =
      '<div class="ctx-item" data-press="standard" data-act="gaddtask" data-group="' + gid + '">在这个团队里加任务</div>' +
      '<div class="ctx-item" data-press="standard" data-act="gaddgroup" data-group="' + gid + '">在下面加一个团队</div>' +
      '<div class="ctx-item danger" data-press="standard" data-act="delblock">删除这个团队</div>';
    placeMenu(cx, cy);
  }

  /* 甘特图：任务行的右键菜单（含完成度、里程碑） */
  function showGanttTaskMenu(cx, cy, cardId, tid) {
    const card = cardById(cardId);
    if (!card) return;
    const task = ganttTask(card, tid);
    if (!task) return;
    const g = ganttGroupOfTask(card, tid);
    floatBarPinned = false;
    floatBar.hidden = true;
    ctxMenu.dataset.sheetcard = cardId;
    ctxMenu.dataset.blockkey = "task:" + tid;
    ctxMenu.innerHTML =
      '<div class="ctx-item" data-press="standard" data-act="gaddtask" data-group="' +
      (g ? g.id : "") + '">在这个团队里加任务</div>' +
      '<div class="ctx-item" data-press="standard" data-act="gtogglems" data-task="' + tid + '">' +
      (task.milestone ? "取消里程碑" : "设为里程碑") + "</div>" +
      '<div class="ctx-item" data-press="standard" data-act="gdone" data-task="' + tid + '" data-done="1">完成 100%</div>' +
      '<div class="ctx-item" data-press="standard" data-act="gdone" data-task="' + tid + '" data-done="0.5">完成 50%</div>' +
      '<div class="ctx-item" data-press="standard" data-act="gdone" data-task="' + tid + '" data-done="0">进度清零</div>' +
      '<div class="ctx-item danger" data-press="standard" data-act="delblock">删除这个任务</div>';
    placeMenu(cx, cy);
  }

  /* 甘特图：周期条右键 —— 加周期 / 给这个周期加一天 / 删周期 */
  function showGanttPeriodMenu(cx, cy, cardId, pid) {
    const card = cardById(cardId);
    if (!card) return;
    floatBarPinned = false;
    floatBar.hidden = true;
    ctxMenu.dataset.sheetcard = cardId;
    ctxMenu.dataset.periodkey = pid;
    ctxMenu.innerHTML =
      '<div class="ctx-item" data-press="standard" data-act="padd">再加一个周期</div>' +
      '<div class="ctx-item" data-press="standard" data-act="pday" data-period="' + pid + '">这个周期加一天</div>' +
      ((card.periods || []).length > 1
        ? '<div class="ctx-item danger" data-press="standard" data-act="pdel">删除这个周期</div>'
        : "");
    placeMenu(cx, cy);
  }

  /* 甘特图：日列右键 —— 给所在周期加一天 / 删这一天 / 加周期 */
  function showGanttDayMenu(cx, cy, cardId, pid) {
    const card = cardById(cardId);
    if (!card) return;
    const p = (card.periods || []).find((x) => x.id === pid);
    const canDel = !!p && ((Number(p.span) || 1) > 1 || (card.periods || []).length > 1);
    floatBarPinned = false;
    floatBar.hidden = true;
    ctxMenu.dataset.sheetcard = cardId;
    ctxMenu.innerHTML =
      '<div class="ctx-item" data-press="standard" data-act="pday" data-period="' + pid + '">这一天所在周期加一天</div>' +
      (canDel
        ? '<div class="ctx-item danger" data-press="standard" data-act="pdelday" data-period="' + pid + '">删除这一天</div>'
        : "") +
      '<div class="ctx-item" data-press="standard" data-act="padd">再加一个周期</div>';
    placeMenu(cx, cy);
  }

  function showSubMenu(cx, cy, cardId, segId) {    floatBarPinned = false;
    floatBar.hidden = true;
    ctxMenu.dataset.sheetcard = cardId;
    ctxMenu.dataset.segkey = segId;
    ctxMenu.innerHTML =
      '<div class="ctx-item" data-press="standard" data-act="addsub">添加要点</div>';
    placeMenu(cx, cy);
  }

  function showSheetMenu(cx, cy, cardId) {
    const card = cardById(cardId);
    if (!card) return;
    floatBarPinned = false;
    floatBar.hidden = true;
    ctxMenu.dataset.sheetcard = cardId;
    const addLabel =
      card.type === "ratio"
        ? "添加分段"
        : card.type === "nine"
        ? "添加一段"
        : card.type === "gantt"
        ? "添加任务"
        : card.type === "lesson"
        ? "加一条有效的做法"
        : card.type === "pipeline"
        ? "添加工序"
        : "添加节点";
    ctxMenu.innerHTML =
      '<div class="ctx-item" data-press="standard" data-act="addstage">' + addLabel + "</div>" +
      (card.type === "gantt"
        ? '<div class="ctx-item" data-press="standard" data-act="gaddgroup">加一个团队</div>' +
          '<div class="ctx-item" data-press="standard" data-act="padd">再加一个周期</div>'
        : "") +
      (card.type === "lesson"
        ? '<div class="ctx-item" data-press="standard" data-act="lsaddbad">加一条踩过的坑</div>'
        : "") +
      (card.type === "ratio" || card.type === "nine" || card.type === "gantt" || card.type === "lesson"
        ? ""
        : '<div class="ctx-item" data-press="standard" data-act="addinput">添加输入</div>');
    placeMenu(cx, cy);
  }

  function showWireMenu(cx, cy, cardId, key) {
    floatBarPinned = false;
    floatBar.hidden = true;
    ctxMenu.dataset.wirecard = cardId;
    ctxMenu.dataset.wirekey = key;
    ctxMenu.innerHTML =
      '<div class="ctx-item danger" data-press="standard" data-act="delwire">删除这条连线</div>';
    placeMenu(cx, cy);
  }

  function showCtxMenu(cx, cy) {
    /* 空白处只留最基础的建卡入口；思考板一律走右栏的新建区 */
    ctxMenu.innerHTML =
      '<div class="ctx-item" data-press="standard" data-act="text">添加文本卡</div>' +
      '<div class="ctx-item" data-press="standard" data-act="plain">添加纯文本</div>' +
      '<div class="ctx-item" data-press="standard" data-act="image">添加图片</div>' +
      '<div class="ctx-sep"></div>' +
      '<div class="ctx-item" data-press="standard" data-act="paste">粘贴<span class="kbd">Ctrl V</span></div>';
    ctxMenu.hidden = false;
    const rect = ctxMenu.getBoundingClientRect();
    const left = Math.min(cx, window.innerWidth - rect.width - 8);
    const top = Math.min(cy, window.innerHeight - rect.height - 8);
    ctxMenu.style.left = left + "px";
    ctxMenu.style.top = top + "px";
  }

  function hideCtxMenu() {
    ctxMenu.hidden = true;
  }

  function showEdgeMenu(cx, cy, edgeId) {
    ctxMenu.dataset.edge = edgeId;
    menuX = cx;
    menuY = cy;
    ctxMenu.innerHTML =
      '<div class="ctx-item" data-press="standard" data-act="edgecolor">颜色</div>' +
      '<div class="ctx-item" data-press="standard" data-act="edgerename">重命名</div>' +
      '<div class="ctx-item danger" data-press="standard" data-act="deledge">删除连线</div>';
    ctxMenu.hidden = false;
    const rect = ctxMenu.getBoundingClientRect();
    ctxMenu.style.left = Math.min(cx, window.innerWidth - rect.width - 8) + "px";
    ctxMenu.style.top = Math.min(cy, window.innerHeight - rect.height - 8) + "px";
  }

  function edgeById(id) {
    return b().edges.find((e) => e.id === id);
  }

  /* 分组列表右键：变色 / 重命名 / 删除 */
  let menuX = 0;
  let menuY = 0;

  function showGroupMenu(cx, cy, gid, src) {
    ctxMenu.dataset.group = gid;
    /* 从左侧列表进来的就在左侧原地改名，从画布进来的就在画布上改 */
    ctxMenu.dataset.gsrc = src || "canvas";
    menuX = cx;
    menuY = cy;
    ctxMenu.innerHTML =
      '<div class="ctx-item" data-press="standard" data-act="groupcolor">颜色</div>' +
      '<div class="ctx-item" data-press="standard" data-act="grouprename">重命名</div>' +
      '<div class="ctx-item danger" data-press="standard" data-act="groupdel">删除分组</div>';
    ctxMenu.hidden = false;
    const rect = ctxMenu.getBoundingClientRect();
    ctxMenu.style.left = Math.min(cx, window.innerWidth - rect.width - 8) + "px";
    ctxMenu.style.top = Math.min(cy, window.innerHeight - rect.height - 8) + "px";
  }

  /* 站内输入框：不再用浏览器原生 prompt */
  let inlineOnOk = null;

  function promptInline(opts) {
    const box = document.querySelector("#inlineEdit");
    const input = document.querySelector("#ieInput");
    if (!box || !input) return;
    document.querySelector("#ieTitle").textContent = opts.title || "重命名";
    input.value = opts.value || "";
    inlineOnOk = opts.onOk || null;
    box.hidden = false;
    const w = box.offsetWidth;
    const h = box.offsetHeight;
    const cx = typeof opts.x === "number" ? opts.x : window.innerWidth / 2;
    const cy = typeof opts.y === "number" ? opts.y : window.innerHeight / 2;
    box.style.left = Math.max(8, Math.min(cx, window.innerWidth - w - 8)) + "px";
    box.style.top = Math.max(8, Math.min(cy, window.innerHeight - h - 8)) + "px";
    input.focus();
    input.select();
  }

  function closeInline() {
    const box = document.querySelector("#inlineEdit");
    if (box) box.hidden = true;
    inlineOnOk = null;
  }

  function commitInline() {
    const input = document.querySelector("#ieInput");
    const val = input ? input.value.trim() : "";
    const fn = inlineOnOk;
    closeInline();
    if (fn) fn(val);
  }

  /* 颜色：点「颜色」弹一张 36 色卡，选一个就生效 */
  let colorTargets = [];
  let colorKind = "group";

  function openColorPop(cx, cy, ids, kind) {
    const pop = document.querySelector("#colorPop");
    if (!pop || !ids || !ids.length) return;
    colorTargets = ids.slice();
    colorKind = kind || "group";
    let active = "";
    if (ids.length === 1) {
      if (colorKind === "group") {
        active = (groupById(ids[0]) || {}).color || "";
      } else if (colorKind === "edge") {
        active = (edgeById(ids[0]) || {}).color || "";
      } else if (colorKind === "board") {
        active = (S.state.boards.find((x) => x.id === ids[0]) || {}).color || "";
      } else {
        const card = cardById(ids[0]) || {};
        active = (colorKind === "meta" ? card.metaColor : card.bg) || "";
      }
    }
    pop.innerHTML =
      S.PALETTE.map(
        (c) =>
          '<button class="cp-sw' +
          (c === active ? " on" : "") +
          '" data-color="' +
          c +
          '" title="' +
          c +
          '" style="background:' +
          c +
          '"></button>'
      ).join("") + '<button class="cp-reset" data-color="">恢复默认颜色</button>';
    pop.hidden = false;
    const rect = pop.getBoundingClientRect();
    /* 右边放不下就翻到左边，永远贴着触发它的那个按钮，不压在上面 */
    let left = cx;
    if (left + rect.width > window.innerWidth - 8) left = cx - rect.width - 16;
    pop.style.left = Math.max(8, Math.min(left, window.innerWidth - rect.width - 8)) + "px";
    pop.style.top = Math.max(8, Math.min(cy, window.innerHeight - rect.height - 8)) + "px";
  }

  function closeColorPop() {
    const pop = document.querySelector("#colorPop");
    if (pop) pop.hidden = true;
    colorTargets = [];
  }

  function applyColor(c) {
    if (!colorTargets.length) return;
    const ids = colorTargets.slice();
    const kind = colorKind;
    closeColorPop();
    setColors(kind, ids, c);
  }

  /* 给指定的分组 / 卡片上色：group=框线，meta=文字区底色，bg=整卡底色
     传空字符串就是恢复默认颜色 */
  function setColors(kind, ids, c) {
    if (!ids || !ids.length) return;
    snapshot();
    const bd = S.board();
    if (kind === "edge") {
      bd.edges.forEach((e) => {
        if (ids.indexOf(e.id) < 0) return;
        if (c) e.color = c;
        else delete e.color;
      });
      B.renderEdges();
    } else if (kind === "board") {
      S.state.boards.forEach((x) => {
        if (ids.indexOf(x.id) < 0) return;
        if (c) x.color = c;
        else delete x.color;
      });
      renderBoardList();
    } else if (kind === "group") {
      bd.groups.forEach((g) => {
        if (ids.indexOf(g.id) >= 0) g.color = c || "#8C8F94";
      });
      B.renderGroups();
    } else {
      bd.cards.forEach((card) => {
        if (ids.indexOf(card.id) < 0) return;
        if (kind === "meta") {
          if (c) card.metaColor = c;
          else delete card.metaColor;
        } else {
          if (c) card.bg = c;
          else delete card.bg;
        }
      });
      B.render();
    }
    S.save();
    renderSidebars();
    renderInspector();
  }

  /* 画板列表右键：变色 / 改名 / 移入收藏夹 / 删除 */
  function showBoardMenu(cx, cy, boardId) {
    ctxMenu.dataset.board = boardId;
    menuX = cx;
    menuY = cy;
    ctxMenu.innerHTML =
      '<div class="ctx-item" data-press="standard" data-act="boardcolor">颜色</div>' +
      '<div class="ctx-item" data-press="standard" data-act="renameboard">重命名画板</div>' +
      '<div class="ctx-item" data-press="standard" data-act="boardmove">移入收藏夹…</div>' +
      (S.state.boards.length > 1 && boardId !== "board_demo"
        ? '<div class="ctx-item danger" data-press="standard" data-act="delboard">删除画板</div>'
        : "");
    ctxMenu.hidden = false;
    const rect = ctxMenu.getBoundingClientRect();
    ctxMenu.style.left = Math.min(cx, window.innerWidth - rect.width - 8) + "px";
    ctxMenu.style.top = Math.min(cy, window.innerHeight - rect.height - 8) + "px";
  }

  /* 收藏夹右键：在里面建画板 / 建子收藏夹 / 改名 / 删除 */
  function showFolderMenu(cx, cy, folderId) {
    ctxMenu.dataset.folder = folderId;
    menuX = cx;
    menuY = cy;
    ctxMenu.innerHTML =
      '<div class="ctx-item" data-press="standard" data-act="foldernewboard">新建画板</div>' +
      '<div class="ctx-item" data-press="standard" data-act="foldernewsub">新建子收藏夹</div>' +
      '<div class="ctx-item" data-press="standard" data-act="folderrename">重命名收藏夹</div>' +
      '<div class="ctx-item danger" data-press="standard" data-act="folderdel">删除收藏夹</div>';
    ctxMenu.hidden = false;
    const rect = ctxMenu.getBoundingClientRect();
    ctxMenu.style.left = Math.min(cx, window.innerWidth - rect.width - 8) + "px";
    ctxMenu.style.top = Math.min(cy, window.innerHeight - rect.height - 8) + "px";
  }

  /* 「移入收藏夹」的二级列表：根层 + 所有收藏夹（缩进表示层级） */
  function showFolderPicker(cx, cy, boardId) {
    const bd = S.state.boards.find((x) => x.id === boardId);
    if (!bd) return;
    ctxMenu.dataset.board = boardId;
    menuX = cx;
    menuY = cy;
    let rows = "";
    const walk = (parentId, depth) => {
      S.state.folders
        .filter((f) => (f.parentId || "") === parentId)
        .forEach((f) => {
          rows +=
            '<div class="ctx-item' +
            ((bd.folderId || "") === f.id ? " is-on" : "") +
            '" data-press="standard" data-act="movedest" data-folder="' +
            f.id +
            '" style="padding-left:' +
            (12 + depth * 14) +
            'px">' +
            escapeHtml(f.name || "未命名收藏夹") +
            "</div>";
          walk(f.id, depth + 1);
        });
    };
    walk("", 0);
    ctxMenu.innerHTML =
      '<div class="ctx-label">移入收藏夹</div>' +
      '<div class="ctx-item' +
      (bd.folderId ? "" : " is-on") +
      '" data-press="standard" data-act="movedest" data-folder="">根层（不归入收藏夹）</div>' +
      (rows || '<div class="ctx-empty">还没有收藏夹，先建一个</div>');
    ctxMenu.hidden = false;
    const rect = ctxMenu.getBoundingClientRect();
    ctxMenu.style.left = Math.min(cx, window.innerWidth - rect.width - 8) + "px";
    ctxMenu.style.top = Math.min(cy, window.innerHeight - rect.height - 8) + "px";
  }

  /* 新建收藏夹：先问名字，确定后才落库 */
  function createFolder(parentId, x, y) {
    promptInline({
      title: "新建收藏夹",
      value: "新收藏夹",
      x: x,
      y: y,
      onOk: (val) => {
        if (!val) return;
        S.newFolder(val, parentId || "");
        renderBoardSelect();
      },
    });
  }

  ctxMenu.addEventListener("pointerdown", (e) => {
    const item = e.target.closest(".ctx-item");
    if (!item) return;
    e.stopPropagation();
    const act = item.dataset.act;
    hideCtxMenu();
    if (act === "text") {
      snapshot();
      const card = S.addTextCard("双击编辑文字", ctxWorld.x, ctxWorld.y);
      B.render();
      setSelection([card.id], false);
      renderSidebars();
      updateEmptyTip();
    } else if (act === "plain") {
      /* 纯文本：没有卡片外壳，直接写一段字在画布上 */
      snapshot();
      const card = S.addPlainText(ctxWorld.x, ctxWorld.y);
      B.render();
      setSelection([card.id], false);
      renderSidebars();
      updateEmptyTip();
    } else if (
      act === "checklist" ||
      act === "lesson" ||
      act === "logicboard" ||
      act === "designboard"
    ) {
      snapshot();
      const card =
        act === "checklist"
          ? S.addChecklist(ctxWorld.x, ctxWorld.y)
          : act === "lesson"
            ? S.addLesson(ctxWorld.x, ctxWorld.y)
            : act === "designboard"
              ? S.addDesignBoard(ctxWorld.x, ctxWorld.y)
              : S.addLogicBoard(ctxWorld.x, ctxWorld.y);
      B.render();
      setSelection([card.id], false);
      renderSidebars();
      updateEmptyTip();
      const el = elOfCard(card.id);
      const first = el ? el.querySelector(".ck-text, .ls-text") : null;
      if (first) setTimeout(() => first.focus(), 40);
    } else if (act === "image") {
      pendingImageAt = { x: ctxWorld.x, y: ctxWorld.y };
      fileInput.click();
    } else if (act === "paste") {
      /* 复制过卡片就粘卡片；没复制过才去读系统剪贴板里的收藏文本 */
      if (cardClipboard && cardClipboard.cards.length) pasteCards();
      else pasteFromClipboard();
    } else if (act === "fit") {
      B.fitAll();
    } else if (act === "edgecolor") {
      const id = ctxMenu.dataset.edge;
      if (id) openColorPop(menuX + 6, menuY + 6, [id], "edge");
    } else if (act === "edgerename") {
      const edge = edgeById(ctxMenu.dataset.edge);
      if (!edge) return;
      promptInline({
        title: "连线文字",
        value: edge.label || "",
        x: menuX,
        y: menuY,
        onOk: (val) => {
          snapshot();
          if (val) edge.label = val;
          else delete edge.label;
          S.save();
          B.renderEdges();
        },
      });
    } else if (act === "delblock") {
      const card = cardById(ctxMenu.dataset.sheetcard);
      if (card && ctxMenu.dataset.blockkey) delSheetBlock(card, ctxMenu.dataset.blockkey);
    } else if (act === "addstage") {
      const card = cardById(ctxMenu.dataset.sheetcard);
      if (card) addSheetStage(card);
    } else if (act === "addinput") {
      const card = cardById(ctxMenu.dataset.sheetcard);
      if (card) addSheetInput(card);
    } else if (act === "stickerdel") {
      const src = ctxMenu.dataset.stickerdel;
      saveCustomStickers(customStickers().filter((s) => s !== src));
      renderStickerGrid();
    } else if (act === "lsaddbad") {
      lessonAddItem(cardById(ctxMenu.dataset.sheetcard), "bads");
    } else if (act === "lsdel") {
      lessonDelItem(cardById(ctxMenu.dataset.sheetcard), ctxMenu.dataset.lskey);
    } else if (act === "lsunlink") {
      const card = cardById(ctxMenu.dataset.sheetcard);
      if (card) {
        snapshot();
        card.sources = (card.sources || []).filter((id) => id !== ctxMenu.dataset.lssrc);
        S.save();
        refreshSheet(card);
      }
    } else if (act === "gaddtask") {
      ganttAddTask(cardById(ctxMenu.dataset.sheetcard), item.dataset.group || "");
    } else if (act === "gaddgroup") {
      ganttAddGroup(cardById(ctxMenu.dataset.sheetcard), item.dataset.group || "");
    } else if (act === "gtogglems") {
      const card = cardById(ctxMenu.dataset.sheetcard);
      const task = card && ganttTask(card, item.dataset.task);
      if (task) {
        snapshot();
        task.milestone = !task.milestone;
        S.save();
        refreshSheet(card);
      }
    } else if (act === "gdone") {
      const card = cardById(ctxMenu.dataset.sheetcard);
      const task = card && ganttTask(card, item.dataset.task);
      if (task) {
        snapshot();
        task.done = Number(item.dataset.done) || 0;
        S.save();
        refreshSheet(card);
      }
    } else if (act === "padd") {
      ganttAddPeriod(cardById(ctxMenu.dataset.sheetcard));
    } else if (act === "pday") {
      ganttAddDay(cardById(ctxMenu.dataset.sheetcard), item.dataset.period || ctxMenu.dataset.periodkey);
    } else if (act === "pdelday") {
      ganttDelDay(cardById(ctxMenu.dataset.sheetcard), item.dataset.period || ctxMenu.dataset.periodkey);
    } else if (act === "pdel") {
      ganttDelPeriod(cardById(ctxMenu.dataset.sheetcard), ctxMenu.dataset.periodkey);
    } else if (act === "addsub") {
      const card = cardById(ctxMenu.dataset.sheetcard);
      const segId = ctxMenu.dataset.segkey;
      if (card && segId) addSheetSub(card, segId);
    } else if (act === "delwire") {
      /* 板内的线：默认线记进 cut 列表，自己拉的线直接从数组里拿掉 */
      const card = cardById(ctxMenu.dataset.wirecard);
      const key = ctxMenu.dataset.wirekey;
      if (!card || !key) return;
      snapshot();
      const own = (card.wires || []).find((w) => w.id === key);
      if (own) card.wires = card.wires.filter((w) => w.id !== key);
      else {
        card.cut = card.cut || [];
        if (card.cut.indexOf(key) < 0) card.cut.push(key);
      }
      S.save();
      B.render();
    } else if (act === "deledge") {
      const id = ctxMenu.dataset.edge;
      if (id) {
        snapshot();
        S.removeEdge(id);
        B.renderEdges();
      }
    } else if (act === "groupcolor") {
      const gid = ctxMenu.dataset.group;
      if (gid) openColorPop(menuX + 6, menuY + 6, [gid]);
    } else if (act === "grouprename") {
      const g = groupById(ctxMenu.dataset.group);
      if (!g) return;
      editGroupNameInline(g.id, ctxMenu.dataset.gsrc === "panel" ? "panel" : "canvas");
    } else if (act === "groupdel") {
      const g = groupById(ctxMenu.dataset.group);
      if (!g) return;
      snapshot();
      S.removeGroups([g.id]);
      S.state.selection = [];
      B.render();
      renderInspector();
      renderSidebars();
      S.save();
    } else if (act === "boardcolor") {
      const id = ctxMenu.dataset.board;
      if (id) openColorPop(menuX + 6, menuY + 6, [id], "board");
    } else if (act === "boardmove") {
      showFolderPicker(menuX, menuY, ctxMenu.dataset.board);
    } else if (act === "movedest") {
      const bid = ctxMenu.dataset.board;
      if (bid && S.moveBoard(bid, item.dataset.folder || "")) renderBoardSelect();
    } else if (act === "foldernewboard") {
      const nb = S.newBoard(undefined, ctxMenu.dataset.folder || "");
      switchBoard(nb.id);
    } else if (act === "foldernewsub") {
      createFolder(ctxMenu.dataset.folder || "", menuX, menuY);
    } else if (act === "folderrename") {
      const f = S.folderById(ctxMenu.dataset.folder);
      if (!f) return;
      promptInline({
        title: "重命名收藏夹",
        value: f.name || "",
        x: menuX,
        y: menuY,
        onOk: (val) => {
          if (!val) return;
          f.name = val;
          S.save();
          renderBoardSelect();
        },
      });
    } else if (act === "folderdel") {
      const f = S.folderById(ctxMenu.dataset.folder);
      if (!f) return;
      S.removeFolder(f.id);
      renderBoardSelect();
    } else if (act === "renameboard") {
      const bd = S.state.boards.find((x) => x.id === ctxMenu.dataset.board);
      if (!bd) return;
      promptInline({
        title: "重命名画板",
        value: bd.name || "",
        x: menuX,
        y: menuY,
        onOk: (val) => {
          if (!val) return;
          bd.name = val;
          S.save();
          renderBoardSelect();
        },
      });
    } else if (act === "delboard") {
      const id = ctxMenu.dataset.board;
      const bd = S.state.boards.find((x) => x.id === id);
      if (!bd) return;
      if (id === "board_demo") {
        flashHint("示例画板是说明书，留着给新用户看，不能删");
        return;
      }
      const prevBoards = S.state.boards.slice();
      const prevActive = S.state.activeBoardId;
      const prevName = bd.name || "未命名";
      S.state.boards = S.state.boards.filter((x) => x.id !== id);
      if (S.state.activeBoardId === id) {
        switchBoard(S.state.boards[0].id);
      } else {
        S.save();
        renderBoardSelect();
      }
      flashUndo("已删除画板「" + prevName + "」", () => {
        S.state.boards = prevBoards;
        switchBoard(prevActive);
      });
    }
  });

  document.addEventListener("pointerdown", (e) => {
    if (!ctxMenu.hidden && !ctxMenu.contains(e.target)) hideCtxMenu();
  });

  window.addEventListener("resize", () => B.applyView());

  /* ── 图片导入 ─────────────────────────────────────── */
  let pendingImageAt = null;

  fileInput.addEventListener("change", () => {
    if (!fileInput.accept.includes("image")) return;
    const files = Array.from(fileInput.files || []);
    if (!files.length) return;
    const at = pendingImageAt || {
      x: B.screenToWorld(window.innerWidth / 2, window.innerHeight / 2).x,
      y: B.screenToWorld(window.innerWidth / 2, window.innerHeight / 2).y,
    };
    snapshot();
    let idx = 0;
    files.forEach((file) => {
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          const ratio = img.naturalHeight / img.naturalWidth;
          S.addImageCard(reader.result, ratio, at.x + idx * 20, at.y + idx * 20);
          idx += 1;
          B.render();
          renderSidebars();
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
    pendingImageAt = null;
    fileInput.value = "";
  });

  /* ── 粘贴导入 ─────────────────────────────────────── */
  /* ── 去重：同一个视频在当前画板里只收一次 ─────────── */
  /* 能拿到视频 id 就按 id 认，短链换一个也不会重复；
     拿不到 id 就按去掉参数的链接认 */
  function videoId(url) {
    const s = String(url || "");
    const m =
      s.match(/(?:video|note|slides)\/(\d{15,25})/) ||
      s.match(/[?&](?:item_id|modal_id|aweme_id)=(\d{15,25})/);
    return m ? m[1] : "";
  }

  function videoKey(url) {
    const s = String(url || "").trim();
    if (!s) return "";
    const id = videoId(s);
    if (id) return "dy:" + id;
    return s.replace(/[?#].*$/, "").replace(/\/+$/, "");
  }

  /* 收件箱 / 扩展条目带自带的 id，优先按它认 */
  function itemKey(c) {
    const raw = String((c && c.id) || "");
    const id = /^\d{12,25}$/.test(raw) ? raw : videoId(c && c.url);
    return id ? "dy:" + id : videoKey(c && c.url);
  }

  /* 当前画板里已经收过的 key */
  function boardKeys() {
    const set = new Set();
    b().cards.forEach((c) => {
      const k = videoKey(c.url);
      if (k) set.add(k);
    });
    return set;
  }

  function importText(text) {
    const parsed = S.parseShareLines(text);
    if (!parsed.length) {
      return 0;
    }
    /* 当前画板里已经有的先剔掉，同一批里重复的也只留一条 */
    const have = boardKeys();
    let skipped = 0;
    const fresh = parsed.filter((p) => {
      const k = videoKey(p.url);
      if (!k || !dedupOn) return true;
      if (have.has(k)) {
        skipped += 1;
        return false;
      }
      have.add(k);
      return true;
    });
    if (!fresh.length) {
      flashHint(skipped + " 条都已经在这张画板里了");
      return 0;
    }
    const cards = fresh.map((p) => ({
      type: "video",
      title: p.title || (p.author ? p.author + "的作品" : "抖音视频 · 待补标题"),
      author: p.author,
      tags: p.tags,
      url: p.url,
      ratio: 1.3333,
    }));
    snapshot();
    const before = b().cards.length;
    S.addCards(cards);
    const created = b().cards.slice(before);
    placeNewCards(created);
    renderSidebars();
    renderInspector();
    updateEmptyTip();
    staggerCards();
    showImportToast(created.map((c) => c.id));

    /* 只贴一条链接时不再联网补标题/作者/封面：卡片先留「待补标题」，要改就在卡片上直接改 */
    if (skipped) flashHint("已跳过 " + skipped + " 条收藏过的");
    return cards.length;
  }

  document.addEventListener("paste", (e) => {
    const ae = document.activeElement;
    if (ae && (ae.tagName === "TEXTAREA" || ae.tagName === "INPUT" || ae.isContentEditable)) return;
    const text = (e.clipboardData || window.clipboardData).getData("text");
    if (!text) return;
    const n = importText(text);
    if (n > 0) e.preventDefault();
  });

  async function pasteFromClipboard() {
    try {
      const text = await navigator.clipboard.readText();
      const n = importText(text);
      if (n === 0) {
        flashHint("剪贴板里没有新的抖音链接");
      }
    } catch (err) {
      clipboardSink.value = "";
      clipboardSink.focus();
      flashHint("浏览器不允许直接读剪贴板，请按 Ctrl+V 粘贴");
    }
  }

  let hintTimer = null;
  function flashHint(msg) {
    hintEl.textContent = msg;
    clearTimeout(hintTimer);
    hintTimer = setTimeout(() => {
      hintEl.innerHTML = hintHTML;
    }, 2600);
  }

  /* 一次点掉的东西得给条后路：底部提示上带一个「撤销」，几秒内可以反悔 */
  function flashUndo(msg, onUndo) {
    clearTimeout(hintTimer);
    hintEl.innerHTML = "";
    const text = document.createElement("span");
    text.textContent = msg;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "hint-undo";
    btn.textContent = "撤销";
    btn.addEventListener("click", () => {
      clearTimeout(hintTimer);
      hintEl.innerHTML = hintHTML;
      onUndo();
    });
    hintEl.append(text, btn);
    hintTimer = setTimeout(() => {
      hintEl.innerHTML = hintHTML;
    }, 6000);
  }

  /* ── 布局：5 列块 + 中心落点避让 ──────────────────── */
  const CARD_W = 120;
  const GAP = 8;
  const COLS = 5;

  function cardH(card) {
    return S.cardHeight(card);
  }

  function blockMetrics(list) {
    const rows = [];
    for (let i = 0; i < list.length; i += COLS) {
      rows.push(Math.max.apply(null, list.slice(i, i + COLS).map(cardH)));
    }
    const cols = Math.min(COLS, list.length);
    return {
      w: cols * CARD_W + (cols - 1) * GAP,
      h: rows.reduce((a, h) => a + h, 0) + Math.max(0, rows.length - 1) * GAP,
    };
  }

  function applyBlock(list, ox, oy) {
    let y = oy;
    for (let r = 0; r * COLS < list.length; r++) {
      const slice = list.slice(r * COLS, r * COLS + COLS);
      let rowH = 0;
      slice.forEach((c, i) => {
        c.x = ox + i * (CARD_W + GAP);
        c.y = y;
        const h = cardH(c);
        if (h > rowH) rowH = h;
      });
      y += rowH + GAP;
    }
  }

  function findFreeSpot(w, h) {
    const cur = b();
    const v = B.getView();
    const ox = (viewport.clientWidth / 2 - v.x) / v.scale - w / 2;
    const oy = (viewport.clientHeight / 2 - v.y) / v.scale - h / 2;
    const rects = cur.cards.map((c) => B.cardRect(c));
    const hit = (x, y) =>
      rects.some((r) => !(x + w <= r.x || x >= r.x + r.w || y + h <= r.y || y >= r.y + r.h));
    if (!hit(ox, oy)) return { x: ox, y: oy };

    const stepX = CARD_W + GAP;
    const stepY = 200;
    for (let ring = 1; ring <= 28; ring++) {
      const cands = [];
      for (let dy = -ring; dy <= ring; dy++) {
        for (let dx = -ring; dx <= ring; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
          cands.push({ x: ox + dx * stepX, y: oy + dy * stepY });
        }
      }
      cands.sort((a, b2) => Math.hypot(a.x - ox, a.y - oy) - Math.hypot(b2.x - ox, b2.y - oy));
      for (let i = 0; i < cands.length; i++) {
        if (!hit(cands[i].x, cands[i].y)) return cands[i];
      }
    }
    return { x: ox, y: oy };
  }

  /* 先把封面图量一遍，拿到真实宽高比再排版，竖视频才不会按 4:3 被压扁 */
  function preloadCovers(list) {
    return new Promise((resolve) => {
      let left = 0;
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        resolve();
      };
      const tick = () => {
        left -= 1;
        if (left <= 0) finish();
      };
      list.forEach((c) => {
        if (!c.cover || c.type === "text") return;
        left += 1;
        const img = new Image();
        img.referrerPolicy = "no-referrer";
        img.onload = () => {
          if (img.naturalWidth && img.naturalHeight) {
            c.ratio = Math.round((img.naturalHeight / img.naturalWidth) * 1000) / 1000;
          }
          tick();
        };
        img.onerror = tick;
        img.src = c.cover;
      });
      if (!left) {
        finish();
        return;
      }
      setTimeout(finish, 4000);
    });
  }

  /* 每 50 张一坨（5 列 × 10 行），第 51 张另起一坨，横向排开 */
  function placeNewCards(list) {
    if (!list.length) return;

    preloadCovers(list).then(() => {
      const chunks = [];
      for (let i = 0; i < list.length; i += S.PER_BLOCK) {
        chunks.push(list.slice(i, i + S.PER_BLOCK));
      }
      const metrics = chunks.map(blockMetrics);
      const gap = S.BLOCK_GAP;
      const totalW = metrics.reduce((a, m) => a + m.w, 0) + gap * (chunks.length - 1);
      const totalH = metrics.reduce((a, m) => Math.max(a, m.h), 0);

      const spot = findFreeSpot(totalW, totalH);
      let x = spot.x;
      chunks.forEach((chunk, i) => {
        applyBlock(chunk, x, spot.y);
        x += metrics[i].w + gap;
      });
      B.render();

      const v = B.getView();
      if (
        totalW * v.scale > viewport.clientWidth * 0.8 ||
        totalH * v.scale > viewport.clientHeight * 0.8
      ) {
        B.fitRect({ x: spot.x, y: spot.y, w: totalW, h: totalH }, 1);
      } else {
        B.setView({
          x: viewport.clientWidth / 2 - (spot.x + totalW / 2) * v.scale,
          y: viewport.clientHeight / 2 - (spot.y + totalH / 2) * v.scale,
          scale: v.scale,
        });
      }
      const nv = B.getView();
      b().view = { x: nv.x, y: nv.y, scale: nv.scale };
      S.save();
    });
  }

  /* ── 右面板：三通道 ───────────────────────────────── */
  const INBOX_KEY = "fc.inbox";
  let pasteTotal = 0;

  function getInbox() {
    try {
      const arr = JSON.parse(localStorage.getItem(INBOX_KEY) || "[]");
      return Array.isArray(arr) ? arr : [];
    } catch (err) {
      return [];
    }
  }

  function setInbox(list) {
    try {
      localStorage.setItem(INBOX_KEY, JSON.stringify(list));
    } catch (err) {
      /* 存储不可用时静默降级 */
    }
    renderInbox();
  }

  /* ── 扩展桥：收扩展推过来的条目 ───────────────────── */
  function extKey(c) {
    return (c.platform || "douyin") + ":" + (c.id || c.url || c.title || "");
  }

  function mapExtItem(it) {
    const isText = it.kind === "text";
    return {
      id: it.id || "",
      platform: it.platform || "douyin",
      type: isText ? "text" : "video",
      title: it.title || "",
      author: it.author || "",
      tags: Array.isArray(it.tags) ? it.tags : [],
      url: it.url || "",
      cover: it.cover || "",
      ratio: 1.3333,
      duration: it.duration || 0,
      text: it.title || "",
    };
  }

  /* 同一 platform:id 只留一条，后到的只补空字段 */
  function mergeInbox(items) {
    const map = new Map();
    getInbox().forEach((c) => map.set(extKey(c), c));
    items.forEach((c) => {
      const k = extKey(c);
      const old = map.get(k);
      if (!old) {
        map.set(k, c);
        return;
      }
      ["title", "author", "cover", "url", "text"].forEach((f) => {
        if (!old[f] && c[f]) old[f] = c[f];
      });
      if (!old.duration && c.duration) old.duration = c.duration;
      if ((!old.tags || !old.tags.length) && c.tags && c.tags.length) old.tags = c.tags;
      if (old.type === "text" && c.type === "video") old.type = "video";
    });
    setInbox(Array.from(map.values()));
  }

  /* 扩展推来的条目：画板里已经收过的不再进收件箱，免得数字虚高、点了又导不进来 */
  function takeExtItems(items, quiet) {
    const have = boardKeys();
    const incoming = items.map(mapExtItem);
    const fresh = incoming.filter((c) => {
      const k = itemKey(c);
      return !(dedupOn && k && have.has(k));
    });
    if (!fresh.length) {
      if (!quiet && incoming.length) flashHint("扩展推来的 " + incoming.length + " 条都已经在这张画板里了");
      updateExtStatus();
      return;
    }
    mergeInbox(fresh);
    updateExtStatus();
    if (!quiet && fresh.length < incoming.length) {
      flashHint("跳过 " + (incoming.length - fresh.length) + " 条已经收过的");
    }
  }

  window.addEventListener("message", (e) => {
    if (e.source !== window) return;
    const d = e.data;
    if (!d || d.__fc !== 1) return;
    /* 桥的报到包：队列空也算连上 */
    if (d.type === "fc-bridge") {
      window.__FAVORITES_CANVAS_EXT__ = true;
      window.__FC_BRIDGE_TOTAL__ = d.total || 0;
      updateExtStatus();
      return;
    }
    if (d.type !== "fc-inbox" || !Array.isArray(d.items)) return;
    window.__FAVORITES_CANVAS_EXT__ = true;
    window.__FC_BRIDGE_TOTAL__ = d.items.length;
    takeExtItems(d.items, false);
  });

  /* 直连兜底：内容脚本万一注入不进来，页面自己找扩展要队列（externally_connectable）
     扩展 ID 优先用桥写进 DOM 的真实值：从别的目录重装扩展时 ID 会变，写死就永远连不上 */
  const FC_EXT_ID_FALLBACK = "chnmgphfpcgjgoabglndaaegndimapca";

  function extId() {
    return document.documentElement.getAttribute("data-fc-ext-id") || FC_EXT_ID_FALLBACK;
  }

  function pullFromExt() {
    const rt = window.chrome && window.chrome.runtime;
    if (!rt || typeof rt.sendMessage !== "function") return;
    try {
      rt.sendMessage(extId(), { type: "fc:get-queue" }, (res) => {
        if (rt.lastError || !res || !res.ok) return; /* 扩展没装或没授权，安静退回桥那条路 */
        window.__FAVORITES_CANVAS_EXT__ = true;
        window.__FC_BRIDGE_TOTAL__ = res.total || 0;
        if (Array.isArray(res.items) && res.items.length) takeExtItems(res.items, true);
        else updateExtStatus();
      });
    } catch (err) {
      /* 页面没被扩展授权直连，忽略 */
    }
  }

  function renderInbox() {
    const list = getInbox();
    const n = list.length;
    inboxCount.textContent = n;
    inboxPlace.disabled = n === 0;
    inboxPlace.textContent = n ? "放到画布 (" + n + ")" : "放到画布";
    railBadge.hidden = n === 0;
    railBadge.textContent = n;
    extBadge.hidden = n === 0;
    extBadge.textContent = n;
    if (!n) {
      inboxEl.innerHTML = '<div class="insp-empty">收件箱是空的</div>';
      return;
    }
    inboxEl.innerHTML = list
      .map(
        (c, i) =>
          '<div class="inbox-item" data-press="standard"><span class="ii-idx">' +
          (i + 1) +
          '</span><span class="ii-title">' +
          escapeHtml(c.title || "未命名") +
          "</span></div>"
      )
      .join("");
  }

  function updateExtStatus() {
    const online = !!window.__FAVORITES_CANVAS_EXT__;
    const injected = !!document.documentElement.getAttribute("data-fc-bridge");
    const total = window.__FC_BRIDGE_TOTAL__ || 0;
    extDot.classList.toggle("on", online);
    extText.textContent = online
      ? "扩展已连接 · 队列 " + total + " 条"
      : injected
        ? "扩展已注入，但没收到队列"
        : "未检测到扩展";
    /* 网页版：用和桌面端同款的状态卡，但没有端口可重启，按钮改成「重新检测」 */
    if (webBox && !hasSvc) {
      webBanner.classList.toggle("bad", !online);
      webBanner.classList.toggle("wait", online && !total);
      webText.textContent = online
        ? (total ? "已连接 · 队列 " + total + " 条" : "已连接 · 队列是空的")
        : injected
          ? "桥在页面里，没收到队列"
          : "未检测到扩展";
    }
    const note = document.querySelector("#extNote");
    if (note) {
      if (hasSvc) {
        note.textContent = "桌面版走本地接收服务：扩展在抖音里滑过的喜欢 / 收藏会自己推过来，不用从网页打开。";
        return;
      }
      note.textContent = online
        ? "扩展活着，抖音里滑过的喜欢 / 收藏 / 收藏夹会自己进来。"
        : injected
          ? "桥在页面里了，只是没收到数据：打开扩展弹窗看一眼队列条数，再刷新本页。"
          : "页面里没有扩展的注入。按顺序确认：① 扩展和本页在同一个浏览器里（Chrome 或 Edge 都行，但必须是同一个）；② 地址栏是 http://localhost:8123/（双击 html 是 file://，得先去扩展详情里打开「允许访问文件网址」）；③ 扩展管理页里这个扩展没停用、没报错——Chrome 是 chrome://extensions，Edge 是 edge://extensions，网站访问权限要选「在所有网站上」。";
    }
  }

  /* 每 2 秒敲一次门，桥活着就会回话；连上之后不再敲 */
  function pingExt() {
    try {
      window.postMessage({ __fc: 1, type: "fc-ping" }, location.origin);
    } catch (e) {
      /* 忽略 */
    }
  }

  /* 每 3 秒敲一次门：桥活着就回话，也让「注入与否」的判断保持新鲜 */
  function watchExt() {
    pingExt();
    pullFromExt();
    setInterval(() => {
      pingExt();
      pullFromExt();
      updateExtStatus();
    }, 3000);
  }

  /* ── 桌面版：本地接收服务 ─────────────────────────── */
  const hasSvc = !!(window.FCDesktop && window.FCDesktop.serviceStatus);

  /* 端口开着 ≠ 扩展连上了：只有真收到推送才算「已连接」，5 分钟内都算在线 */
  const SVC_FRESH_MS = 5 * 60 * 1000;

  function svcClock(ts) {
    const d = new Date(ts);
    const p = (n) => (n < 10 ? "0" + n : "" + n);
    return p(d.getHours()) + ":" + p(d.getMinutes());
  }

  function renderSvcStatus(st) {
    const ok = !!(st && st.ok);
    const last = (st && st.lastPush) || 0;
    const fresh = ok && last > 0 && Date.now() - last < SVC_FRESH_MS;
    svcBanner.classList.toggle("bad", !ok);
    svcBanner.classList.toggle("wait", ok && !fresh);
    if (!ok) {
      svcText.textContent = "未就绪 · " + ((st && st.error) || "本地接收端口没起来，点下面重启");
      svcBanner.title = "本机端口没起来，扩展推不进来";
      return;
    }
    if (fresh) {
      svcText.textContent = "已连接 · " + svcClock(last) + " 收到 " + ((st && st.lastCount) || 0) + " 条";
      svcBanner.title = "最近 5 分钟内真收到过扩展推来的条目";
      return;
    }
    svcText.textContent = last
      ? "端口在听 · 上次推送 " + svcClock(last)
      : "端口在听 · 还没收到扩展推送";
    svcBanner.title = "端口开着，但最近 5 分钟没收到推送（扩展没开、或没在抖音里采集）";
  }

  async function refreshSvc() {
    if (!hasSvc) return;
    try {
      renderSvcStatus(await window.FCDesktop.serviceStatus());
    } catch (err) {
      renderSvcStatus({ ok: false, port: null, queue: 0, error: String(err.message || err) });
    }
  }

  /* 服务推过来的新条目：和扩展那条链路共用去重 + 收件箱 */
  function takeSvcItems(items) {
    if (!Array.isArray(items) || !items.length) return;
    const have = boardKeys();
    const incoming = items.map(mapExtItem);
    const fresh = incoming.filter((c) => {
      const k = itemKey(c);
      return !(dedupOn && k && have.has(k));
    });
    if (fresh.length) mergeInbox(fresh);
    refreshSvc();
  }

  /* 网页版：重新敲一次门，看扩展有没有回话 */
  function onWebRecheck() {
    if (webRecheck) {
      webRecheck.disabled = true;
      webText.textContent = "正在重新检测…";
    }
    pingExt();
    pullFromExt();
    updateExtStatus();
    setTimeout(() => {
      if (webRecheck) webRecheck.disabled = false;
      updateExtStatus();
    }, 1200);
  }

  async function onSvcRestart() {
    if (!hasSvc) return;
    svcRestart.disabled = true;
    svcText.textContent = "正在重启接收端口…";
    try {
      const st = await window.FCDesktop.restartService();
      renderSvcStatus(st);
      flashHint(st && st.ok ? "端口已重启，等着扩展推过来" : "重启失败：" + ((st && st.error) || "端口被占用"));
    } catch (err) {
      flashHint("重启失败：" + String(err.message || err));
    }
    svcRestart.disabled = false;
  }

  function setTab(name) {
    Array.prototype.forEach.call(rightTabs.querySelectorAll(".tab"), (t) => {
      t.classList.toggle("is-on", t.dataset.tab === name);
    });
    Array.prototype.forEach.call(document.querySelectorAll(".tab-pane"), (p) => {
      p.hidden = p.dataset.pane !== name;
    });
    if (name === "paste") {
      pasteTotal = 0;
      pasteCountEl.textContent = "本次已添加 0";
      setTimeout(() => {
        try {
          pasteInput.focus();
        } catch (err) {
          /* 忽略 */
        }
      }, 40);
    }
    if (name === "ext") {
      updateExtStatus();
      renderInbox();
    }
  }

  function doPaste() {
    const text = pasteInput.value;
    if (!text.trim()) {
      flashHint("先把分享文案粘进来");
      pasteInput.focus();
      return;
    }
    const n = importText(text);
    if (n > 0) {
      pasteInput.value = "";
      pasteTotal += n;
      pasteCountEl.textContent = "本次已添加 " + pasteTotal;
      pasteInput.focus();
    } else {
      flashHint("没有新增：文案里没有链接，或者这条已经收藏过了");
    }
  }

  function placeInbox() {
    const list = getInbox();
    if (!list.length) return;
    /* 画板里已经收过的直接挡掉，扩展重复推过来也不会重复落地 */
    const have = boardKeys();
    let skipped = 0;
    const fresh = [];
    list.forEach((c) => {
      const k = itemKey(c);
      if (dedupOn && k && have.has(k)) {
        skipped += 1;
        return;
      }
      if (k) have.add(k);
      fresh.push(c);
    });
    setInbox([]);
    if (!fresh.length) {
      flashHint("这 " + skipped + " 条都已经在这张画板里了");
      return;
    }
    snapshot();
    const before = b().cards.length;
    S.addCards(
      fresh.map((c) => ({
        type: c.type || "video",
        title: c.title || "",
        author: c.author || "",
        tags: c.tags || [],
        url: c.url || "",
        cover: c.cover || "",
        ratio: c.ratio || 1.3333,
        duration: c.duration || 0,
        text: c.text || "",
      }))
    );
    const created = b().cards.slice(before);
    placeNewCards(created);
    renderSidebars();
    renderInspector();
    updateEmptyTip();
    staggerCards();
    flashHint(
      "已放入 " + created.length + " 张" + (skipped ? " · 跳过 " + skipped + " 条收藏过的" : "") + " · Ctrl+Z 可撤销"
    );
    showImportToast(created.map((c) => c.id));
  }

  /* ── 左面板：分组 + 统计 ─────────────────────────── */
  /* 封面已经落到本地（assets/covers 或内嵌）的卡片数量，评委断网也能看到图 */
  function localCoverRow(cur) {
    const media = cur.cards.filter((c) => c.type !== "text");
    if (!media.length) return "";
    const local = media.filter((c) => c.cover && !/^https?:/i.test(c.cover)).length;
    return (
      '<div class="stat-row"><span>本地封面</span><b>' +
      local +
      "<em>/" +
      media.length +
      "</em></b></div>"
    );
  }

  function renderSidebars() {
    const cur = b();
    const stats = document.querySelector("#stats");

    /* 分组已经并进左栏画板列表，这里只留统计 */
    stats.innerHTML =
      '<div class="stat-row"><span>卡片</span><b>' +
      cur.cards.length +
      "</b></div>" +
      '<div class="stat-row"><span>分组</span><b>' +
      cur.groups.length +
      "</b></div>" +
      '<div class="stat-row"><span>连线</span><b>' +
      cur.edges.length +
      "</b></div>" +
      localCoverRow(cur);

    renderThinkNew();
    renderThinkList(cur);
  }

  /* ── 右栏下半：思考板。面板只认这张类型表 ────────────────
     以后新增一种板：往表里加一行 + 写内容渲染器，右栏自动多一个入口 */
  const THINK_TYPES = [
    {
      id: "logicboard",
      name: "灵感逻辑板",
      tip: "点线面体",
      size: [1620, 1080],
      make: (x, y) => S.addLogicBoard(x, y),
      meta: () => "点线面体",
    },
    {
      id: "designboard",
      name: "系统设计板",
      tip: "七格白板",
      size: [1360, 880],
      make: (x, y) => S.addDesignBoard(x, y),
      meta: (c) => {
        const f = c.fields || {};
        const cap = f.cap || {};
        let n = 0;
        ["questions", "notes", "thoughts", "features", "api", "data"].forEach((k) => {
          if (String(f[k] || "").trim()) n += 1;
        });
        Object.keys(cap).forEach((k) => {
          if (String(cap[k] || "").trim()) n += 1;
        });
        return "已填 " + n;
      },
    },
    {
      id: "pipeline",
      name: "管线拆解板",
      tip: "竖向流水线 · 注记 · 旁路",
      size: [980, 1080],
      make: (x, y) => S.addPipeline(x, y),
      meta: (c) => (c.stages || []).length + " 道工序",
    },
    {
      id: "diagram",
      name: "结构框图卡",
      tip: "嵌套容器 · ×N · 旁路",
      size: [920, 980],
      make: (x, y) => S.addDiagram(x, y),
      meta: (c) => (c.nodes || []).length + " 个节点",
    },
    {
      id: "ratio",
      name: "面积占比图",
      tip: "面积 = 占比 · 块可拖可缩",
      size: [980, 620],
      make: (x, y) => S.addRatio(x, y),
      meta: (c) => (c.segs || []).length + " 段",
    },
    {
      id: "nine",
      name: "九格爆款拆解",
      tip: "五列七块 · 结尾引导",
      size: [1060, 900],
      make: (x, y) => S.addNine(x, y),
      meta: (c) => (c.cells || []).length + " 格",
    },
    {
      id: "gantt",
      name: "甘特图",
      tip: "团队 / 任务 / 时间条 · 条可拖，红线可拖",
      size: [1080, 980],
      make: (x, y) => S.addGantt(x, y),
      meta: (c) => {
        let n = 0;
        (c.groups || []).forEach((g) => (n += (g.tasks || []).length));
        return (c.groups || []).length + " 组 · " + n + " 项";
      },
    },
    {
      id: "checklist",
      name: "行动清单",
      tip: "分层待办",
      size: [620, 620],
      make: (x, y) => S.addChecklist(x, y),
      meta: (c) => {
        let total = 0;
        let done = 0;
        S.sheetGroups(c).forEach((g) =>
          (g.items || []).forEach((i) => {
            total += 1;
            if (i.done) done += 1;
          })
        );
        return done + " / " + total;
      },
    },
    {
      id: "lesson",
      name: "他人案例分析板",
      tip: "来源·前提·坑",
      size: [560, 520],
      make: (x, y) => S.addLesson(x, y),
      meta: (c) => "来源 " + (c.sources || []).length,
    },
  ];

  const thinkType = (type) => THINK_TYPES.find((t) => t.id === type) || null;

  /* 新建区：按类型表生成按钮，表里有几行就几行 */
  function renderThinkNew() {
    const box = document.querySelector("#thinkNew");
    if (!box) return;
    box.innerHTML = "";
    const cards = b().cards;
    THINK_TYPES.forEach((def) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "think-newbtn";
      btn.dataset.press = "standard";
      btn.title = "新建一块「" + def.name + "」" + (def.tip ? "：" + def.tip : "");
      const n = cards.filter((c) => c.type === def.id).length;
      btn.innerHTML =
        '<span class="tb-plus">＋</span><span class="tb-name">' +
        escapeHtml(def.name) +
        '</span><span class="tb-count">' +
        n +
        "</span>";
      btn.addEventListener("click", () => createThinkBoard(def));
      box.appendChild(btn);
    });
  }

  /* 新建一块：落在当前视口中心，撞到已有卡片就从中心往外找空位 */
  function createThinkBoard(def) {
    snapshot();
    const spot = findFreeSpot(def.size[0], def.size[1]);
    const card = def.make(spot.x, spot.y);
    B.render();
    setSelection([card.id], false);
    renderSidebars();
    updateEmptyTip();
    const el = elOfCard(card.id);
    const first = el ? el.querySelector(".ck-text, .ls-text") : null;
    if (first) setTimeout(() => first.focus(), 40);
    return card;
  }

  /* ── 贴图：内置手绘贴图 + 用户自己上传的 ───────────── */
  const STICKER_BUILTIN = [
    "assets/stickers/sticker-1.png",
    "assets/stickers/sticker-2.png",
    "assets/stickers/sticker-3.png",
    "assets/stickers/sticker-4.png",
    "assets/stickers/sticker-5.png",
    "assets/stickers/sticker-6.png",
    "assets/stickers/sticker-7.png",
  ];
  const STICKER_KEY = "fc.stickers";

  function customStickers() {
    try {
      const raw = localStorage.getItem(STICKER_KEY);
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch (err) {
      return [];
    }
  }

  function saveCustomStickers(arr) {
    try {
      localStorage.setItem(STICKER_KEY, JSON.stringify(arr));
    } catch (err) {
      /* 存不下就只在本轮可用 */
    }
  }

  function renderStickerGrid() {
    const box = document.querySelector("#stickerGrid");
    if (!box) return;
    box.innerHTML = "";

    const add = document.createElement("button");
    add.type = "button";
    add.className = "sticker-add";
    add.dataset.press = "compact";
    add.title = "上传自己的贴图";
    add.innerHTML = '<span class="sa-plus">＋</span>';
    add.addEventListener("click", () => pickStickerFile());
    box.appendChild(add);

    STICKER_BUILTIN.forEach((src) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "sticker-item";
      btn.dataset.press = "compact";
      btn.title = "点一下贴到画布上";
      btn.innerHTML = '<img src="' + src + '" alt="" draggable="false" />';
      btn.addEventListener("click", () => addStickerToBoard(src));
      box.appendChild(btn);
    });

    /* 自己上传的才能删：右键出「删除这张贴图」 */
    customStickers().forEach((src) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "sticker-item is-custom";
      btn.dataset.press = "compact";
      btn.title = "点一下贴到画布上 · 右键可删除";
      btn.innerHTML = '<img src="' + src + '" alt="" draggable="false" />';
      btn.addEventListener("click", () => addStickerToBoard(src));
      btn.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        showStickerMenu(e.clientX, e.clientY, src);
      });
      box.appendChild(btn);
    });
  }

  /* 贴图面板：自己上传的贴图可以右键删掉 */
  function showStickerMenu(cx, cy, src) {
    floatBarPinned = false;
    floatBar.hidden = true;
    ctxMenu.dataset.stickerdel = src;
    ctxMenu.innerHTML =
      '<div class="ctx-item danger" data-press="standard" data-act="stickerdel">删除这张贴图</div>';
    placeMenu(cx, cy);
  }

  let stickerInput = null;
  function pickStickerFile() {
    if (!stickerInput) {
      stickerInput = document.createElement("input");
      stickerInput.type = "file";
      stickerInput.accept = "image/*";
      stickerInput.addEventListener("change", () => {
        const f = stickerInput.files && stickerInput.files[0];
        stickerInput.value = "";
        if (!f) return;
        const reader = new FileReader();
        reader.onload = () => {
          shrinkSticker(String(reader.result), (small) => {
            const arr = customStickers();
            arr.push(small);
            saveCustomStickers(arr.slice(-12));
            renderStickerGrid();
          });
        };
        reader.readAsDataURL(f);
      });
    }
    stickerInput.click();
  }

  /* 上传的图先压到 320px 内，免得把本地存储撑满 */
  function shrinkSticker(dataUrl, done) {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, 320 / Math.max(img.naturalWidth, img.naturalHeight));
      if (scale === 1 && dataUrl.length < 60000) {
        done(dataUrl);
        return;
      }
      const cv = document.createElement("canvas");
      cv.width = Math.max(1, Math.round(img.naturalWidth * scale));
      cv.height = Math.max(1, Math.round(img.naturalHeight * scale));
      cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height);
      done(cv.toDataURL("image/png"));
    };
    img.onerror = () => done(dataUrl);
    img.src = dataUrl;
  }

  /* 点贴图：在视口中心贴成一张图片卡 */
  function addStickerToBoard(src) {
    const img = new Image();
    img.onload = () => {
      snapshot();
      const ratio = img.naturalWidth / img.naturalHeight || 1;
      const w = 180;
      const h = Math.max(60, Math.round(w / ratio));
      const spot = findFreeSpot(w, h);
      const card = S.addImageCard(src, ratio, spot.x, spot.y);
      card.w = w;
      card.h = h;
      /* 贴图是透明底的，卡片本身不要白底和框 */
      card.sticker = true;
      S.save();
      B.render();
      setSelection([card.id], false);
      renderSidebars();
      updateEmptyTip();
    };
    img.src = src;
  }

  function renderThinkList(cur) {
    const box = document.querySelector("#thinkList");
    if (!box) return;
    const count = document.querySelector("#thinkCount");
    const boards = cur.cards.filter((c) => thinkType(c.type));
    if (count) count.textContent = boards.length ? boards.length + " 块" : "";
    box.innerHTML = "";
    if (!boards.length) {
      box.innerHTML =
        '<div class="think-empty">还没有思考板。点上面的按钮新建一块，再把视频卡拖上去。</div>';
      return;
    }
    boards.forEach((c) => {
      const def = thinkType(c.type);
      const item = document.createElement("div");
      item.className = "think-item";
      item.dataset.press = "standard";
      item.title = "点一下飞到这块板";
      item.innerHTML =
        '<span class="think-badge">' +
        escapeHtml(def.name) +
        "</span>" +
        '<span class="think-name">' +
        escapeHtml(c.title || "未命名") +
        "</span>" +
        '<span class="think-meta">' +
        escapeHtml(def.meta ? def.meta(c) : "") +
        "</span>";
      item.addEventListener("click", () => {
        B.fitRect(B.cardRect(c), 1);
        setSelection([c.id], false);
        flashCards([c.id]);
      });
      box.appendChild(item);
    });
  }

  function timeLabel(t) {
    const d = new Date(t || Date.now());
    const pad = (n) => (n < 10 ? "0" + n : String(n));
    return d.getMonth() + 1 + "月" + d.getDate() + "日 " + pad(d.getHours()) + ":" + pad(d.getMinutes());
  }

  /* ── 导入完成后的临时提示条：想回头找这批，一分钟内点得到 ── */
  let toastTimer = 0;

  function showImportToast(ids, at) {
    const el = document.querySelector("#importToast");
    if (!el || !ids.length) return;
    el.innerHTML =
      '<span class="it-text">' +
      timeLabel(at) +
      " 导入 " +
      ids.length +
      " 张</span>" +
      '<span class="it-actions"><button class="it-btn" data-topo="1" data-press="standard">定位</button>' +
      '<button class="it-close" data-close="1" title="关掉">×</button></span>';
    el.hidden = false;
    el.querySelector("[data-topo]").addEventListener("click", () => {
      const bd = S.board();
      const cards = ids.map((id) => bd.cards.find((c) => c.id === id)).filter(Boolean);
      if (cards.length) {
        B.fitRect(B.unionRect(cards.map(B.cardRect)), 1);
        flashCards(ids);
      }
      hideImportToast();
    });
    el.querySelector("[data-close]").addEventListener("click", hideImportToast);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hideImportToast, 60000);
  }

  function hideImportToast() {
    clearTimeout(toastTimer);
    const el = document.querySelector("#importToast");
    if (el) el.hidden = true;
  }

  /* 点导航飞过去之后，把这批卡片亮出来，其余压暗。
     画布会重排 DOM，所以用 MutationObserver 兜着，重排后再刷一遍状态。 */
  let flashSet = null;
  let flashTimer = 0;
  let flashObs = null;

  function applyFlash() {
    if (!flashSet) return;
    B.els.layerCards.querySelectorAll(".card").forEach((el) => {
      const on = flashSet.has(el.dataset.id);
      el.classList.toggle("is-hi", on);
      el.classList.toggle("is-dim", !on);
    });
  }

  function flashCards(ids) {
    flashSet = new Set(ids);
    applyFlash();
    if (!flashObs) {
      flashObs = new MutationObserver(applyFlash);
      flashObs.observe(B.els.layerCards, { childList: true });
    }
    clearTimeout(flashTimer);
    flashTimer = setTimeout(clearFlash, 3200);
  }

  function clearFlash() {
    clearTimeout(flashTimer);
    flashSet = null;
    if (flashObs) {
      flashObs.disconnect();
      flashObs = null;
    }
    B.els.layerCards
      .querySelectorAll(".card.is-hi, .card.is-dim")
      .forEach((el) => el.classList.remove("is-hi", "is-dim"));
  }

  /* ── 浮动工具条：右键弹出的竖向操作条 ──────────────── */
  let floatBarPinned = false;
  let floatBarAt = null;
  let pendingConnect = null;
  let fbColorOpen = false;

  function selRef() {
    const id = S.state.selection[0];
    if (!id) return null;
    return { type: groupById(id) ? "group" : "card", id: id };
  }

  function startConnect(ref) {
    if (!ref) return;
    pendingConnect = ref;
    viewport.classList.add("connecting");
    flashHint("再点一张卡片完成连线 · Esc 取消");
  }

  function cancelConnect() {
    pendingConnect = null;
    viewport.classList.remove("connecting");
  }

  function completeConnect(target) {
    if (!pendingConnect || !target) return false;
    const same = target.type === pendingConnect.type && target.id === pendingConnect.id;
    if (!same) {
      snapshot();
      S.addEdge(pendingConnect, target);
      B.renderEdges();
    }
    cancelConnect();
    return true;
  }

  /* 封面是不是硬盘上的文件（桌面版下载后才算） */
  function isDesktopBridge() {
    return !!(window.FCDesktop && window.FCDesktop.revealFile);
  }

  /* 右键 →「打开文件所在位置」：没落盘的先下这一张再打开 */
  async function revealSelectedCover() {
    const card = b().cards.find((c) => c.id === S.state.selection[0]);
    if (!card) return;
    if (isDesktopBridge()) {
      let cover = String(card.cover || "");
      if (!/^file:/i.test(cover)) {
        if (!/^https?:/i.test(cover)) {
          flashHint("这张卡片还没有封面");
          return;
        }
        flashHint("这张封面还没存到本地，先下载…");
        const res = await window.FCDesktop.localizeCovers([
          { id: card.id, url: card.url || "", title: card.title || "", cover: cover, type: card.type },
        ]);
        const f = res && res.ok && (res.files || [])[0];
        if (!f) {
          flashHint("封面下载失败，链接可能已经过期");
          return;
        }
        card.coverSource = cover;
        card.cover = f.file;
        if (f.ratio) card.ratio = f.ratio;
        S.save();
        B.render();
        renderSidebars();
        cover = f.file;
      }
      window.FCDesktop.revealFile(cover);
      return;
    }
    saveCoverAsFile(card);
  }

  /* 网页版没有文件系统权限：把这张封面直接存成文件丢进下载目录 */
  async function saveCoverAsFile(card) {
    let cover = String(card.cover || "");
    if (/^https?:/i.test(cover)) {
      try {
        const got = await coverToDataUrl(cover);
        card.coverSource = cover;
        card.cover = got.dataUrl;
        card.ratio = got.ratio;
        cover = got.dataUrl;
        S.save();
        B.render();
        renderSidebars();
      } catch (err) {
        flashHint("这张封面读不出来，链接可能已经过期");
        return;
      }
    }
    if (cover.indexOf("data:") !== 0) {
      flashHint("这张卡片还没有封面");
      return;
    }
    const a = document.createElement("a");
    a.href = cover;
    a.download =
      (card.title || "封面").replace(/[\\/:*?"<>|\s]+/g, "_").slice(0, 24) +
      (cover.indexOf("data:image/png") === 0 ? ".png" : ".webp");
    document.body.appendChild(a);
    a.click();
    a.remove();
    flashHint("封面已另存到浏览器的下载目录");
  }

  /* 右栏「选中的卡片」区：只有文字卡 / 视频卡才显示字号调节 */
  function renderCardProps() {
    const head = document.querySelector("#cardPropHead");
    const box = document.querySelector("#cardProps");
    if (!head || !box) return;
    const sel = S.state.selection;
    const card = sel.length === 1 ? cardById(sel[0]) : null;
    const ok = !!card && (card.type === "text" || card.type === "video");
    head.hidden = !ok;
    box.hidden = !ok;
    if (!ok) return;
    const val = document.querySelector("#fsVal");
    if (val) val.textContent = Math.round((card.fs || 1) * 100) + "%";
  }

  /* 卡片字号：只放大缩小字，卡片本身不动；范围 60% ~ 300% */
  function bumpCardFont(d) {
    const card = cardById(S.state.selection[0]);
    if (!card) return;
    const cur = card.fs || 1;
    const next = Math.round(Math.min(3, Math.max(0.6, cur + d)) * 10) / 10;
    if (next === cur) return;
    card.fs = next;
    const el = elOfCard(card.id);
    if (el) el.style.setProperty("--fs", next);
    S.save();
    renderInspector();
    flashHint("字号 " + Math.round(next * 100) + "%");
  }

  function resetCardFont() {
    const card = cardById(S.state.selection[0]);
    if (!card) return;
    delete card.fs;
    const el = elOfCard(card.id);
    if (el) el.style.removeProperty("--fs");
    S.save();
    renderInspector();
    flashHint("字号已恢复 100%");
  }

  function renderInspector() {
    renderCardProps();
    const sel = S.state.selection;
    if (!sel.length) {
      floatBarPinned = false;
      fbColorOpen = false;
      floatBar.hidden = true;
      floatBar.innerHTML = "";
      return;
    }

    const groups = sel.map(groupById).filter(Boolean);
    let html = "";

    /* 工具栏里点开「颜色」：36 格直接在工具条里铺开，不再飞一个浮层出去 */
    const colorGrid = (kind, active) =>
      '<div class="fb-grid" data-kind="' + kind + '">' +
      S.PALETTE.map(
        (c) =>
          '<button class="cp-sw' +
          (c === active ? " on" : "") +
          '" data-fbcolor="' +
          c +
          '" title="' +
          c +
          '" style="background:' +
          c +
          '"></button>'
      ).join("") +
      "</div>" +
      '<button class="cp-reset" data-fbcolor="" data-kind="' +
      kind +
      '">恢复默认颜色</button>';

    /* 点了「颜色」：工具条里只留 36 格色卡，其它按钮全部让位 */
    if (fbColorOpen) {
      const one = sel.length === 1 ? groupById(sel[0]) || cardById(sel[0]) : null;
      let kind = "group";
      let active = "";
      if (one && one.type) {
        kind = one.type === "text" ? "bg" : "meta";
        active = kind === "meta" ? one.metaColor || "" : one.bg || "";
      } else if (one) {
        active = one.color || "";
      }
      floatBar.innerHTML = colorGrid(kind, active);
      floatBar.classList.add("wide");
      floatBar.hidden = !floatBarPinned;
      if (floatBarPinned) placeFloatBar();
      return;
    }

    if (groups.length === 1 && sel.length === 1) {
      const g = groups[0];
      html +=
        '<button class="fb-btn" data-act="renamegroup" data-press="compact">重命名</button>';
      html +=
        '<button class="fb-btn" data-act="color" data-kind="group" data-press="compact">颜色</button>';
      html += '<button class="fb-btn danger" data-act="delete" data-press="compact">删除分组</button>';
    } else {
      const canGroup = sel.length >= 2;
      html += '<button class="fb-btn" data-act="copy" data-press="compact">复制</button>';
      if (cardClipboard && cardClipboard.cards.length) {
        html += '<button class="fb-btn" data-act="paste" data-press="compact">粘贴</button>';
      }
      html +=
        '<button class="fb-btn" data-act="group" data-press="compact"' +
        (canGroup ? "" : " disabled") +
        ">打组</button>";
      /* 封面在硬盘上时给「打开文件所在位置」；网页版没有文件系统，改成另存为文件 */
      if (sel.length === 1) {
        const one = cardById(sel[0]);
        if (
          one &&
          (one.type === "checklist" ||
            one.type === "lesson" ||
            one.type === "logicboard" ||
            one.type === "designboard" ||
            one.type === "pipeline" ||
            one.type === "diagram")
        ) {
          html +=
            '<button class="fb-btn" data-act="rename" data-press="compact">重命名</button>';
        }
        if (one && one.type !== "text") {
          html +=
            '<button class="fb-btn" data-act="cardcolor" data-kind="meta" data-press="compact">颜色</button>';
        } else if (one) {
          html +=
            '<button class="fb-btn" data-act="cardcolor" data-kind="bg" data-press="compact">颜色</button>';
        }
        /* 文字类卡片的字号在右栏调（见 renderCardProps） */
      }
      html += '<button class="fb-btn danger" data-act="delete" data-press="compact">删除</button>';
    }

    floatBar.innerHTML = html;
    floatBar.classList.toggle("wide", fbColorOpen);
    floatBar.hidden = !floatBarPinned;
    if (floatBarPinned) placeFloatBar();
  }

  function placeFloatBar() {
    if (floatBar.hidden) return;
    const els = S.state.selection
      .map(
        (id) =>
          B.els.layerCards.querySelector('[data-id="' + id + '"]') ||
          B.els.layerGroups.querySelector('[data-id="' + id + '"]')
      )
      .filter(Boolean);
    if (!els.length) return;

    let l = Infinity;
    let t = Infinity;
    let r = -Infinity;
    let d = -Infinity;
    els.forEach((el) => {
      const q = el.getBoundingClientRect();
      if (q.left < l) l = q.left;
      if (q.top < t) t = q.top;
      if (q.right > r) r = q.right;
      if (q.bottom > d) d = q.bottom;
    });

    const w = floatBar.offsetWidth;
    const h = floatBar.offsetHeight;
    let x;
    let y;
    if (floatBarAt) {
      // 右键：贴在鼠标旁边，优先右下
      x = floatBarAt.x + 10;
      y = floatBarAt.y + 10;
      if (x + w > window.innerWidth - 8) x = floatBarAt.x - w - 10;
      if (y + h > window.innerHeight - 8) y = floatBarAt.y - h - 10;
      x = Math.max(8, x);
      y = Math.max(56, y);
    } else {
      x = r + 12;
      if (x + w > window.innerWidth - 8) x = l - w - 12;
      x = Math.max(8, x);
      y = t + (d - t) / 2 - h / 2;
      y = Math.max(56, Math.min(window.innerHeight - h - 8, y));
    }
    floatBar.style.left = x + "px";
    floatBar.style.top = y + "px";
  }

  function escapeHtml(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function updateEmptyTip() {
    emptyTip.hidden = b().cards.length > 0;
  }

  /* ── 顶栏 / 面板按钮 ──────────────────────────────── */
  function renderBoardSelect() {
    const sel = document.querySelector("#boardSelect");
    sel.innerHTML = "";
    const folders = S.state.folders || [];
    const addOpt = (bd, parent) => {
      const o = document.createElement("option");
      o.value = bd.id;
      o.textContent = bd.name;
      if (bd.id === S.state.activeBoardId) o.selected = true;
      parent.appendChild(o);
    };
    /* 根层画板先列，再按收藏夹分层；optgroup 不能嵌套，用路径名当分组标题 */
    S.state.boards
      .filter((bd) => !(bd.folderId || ""))
      .forEach((bd) => addOpt(bd, sel));
    const walk = (parentId) => {
      folders
        .filter((f) => (f.parentId || "") === parentId)
        .forEach((f) => {
          const kids = S.state.boards.filter((bd) => (bd.folderId || "") === f.id);
          if (kids.length) {
            const og = document.createElement("optgroup");
            og.label = S.folderPath(f.id).join(" / ");
            kids.forEach((bd) => addOpt(bd, og));
            sel.appendChild(og);
          }
          walk(f.id);
        });
    };
    walk("");
    renderBoardList();
  }

  /* 左侧画板列表：收藏夹可以一层套一层，画板能拖进拖出 */
  function renderBoardList() {
    const list = document.querySelector("#boardList");
    if (!list) return;
    const cur = S.state.activeBoardId;
    const folders = S.state.folders || [];
    let html = "";

    const walk = (parentId, depth) => {
      folders
        .filter((f) => (f.parentId || "") === parentId)
        .forEach((f) => {
          html +=
            '<div class="block-item folder-item' +
            (f.collapsed ? " is-folded" : "") +
            '" data-folder="' +
            f.id +
            '" data-depth="' +
            depth +
            '" data-press="standard" draggable="true" style="--depth:' +
            depth +
            '"><span class="fd-arrow">▾</span><span class="fd-name"><span class="fd-prefix">收藏夹 |</span>' +
            escapeHtml(f.name || "未命名收藏夹") +
            '</span><span class="bd-count">' +
            S.folderBoardCount(f.id) +
            "</span></div>";
          if (!f.collapsed) walk(f.id, depth + 1);
        });
      S.state.boards
        .filter((bd) => (bd.folderId || "") === parentId)
        .forEach((bd) => {
          const groups = bd.groups || [];
          html +=
            '<div class="block-item board-item' +
            (bd.id === cur ? " is-on" : "") +
            '" data-board="' +
            bd.id +
            '" data-depth="' +
            depth +
            '" data-press="standard" draggable="true" style="--depth:' +
            depth +
            '">' +
            '<span class="bd-caret ph-arrow' +
            (bd.groupsOpen ? "" : " closed") +
            '" data-bdopen="' +
            bd.id +
            '" title="展开 / 收起这个画板的分组"></span>' +
            '<span class="bd-name">' +
            (bd.color ? '<span class="bi-dot" style="background:' + bd.color + '"></span>' : "") +
            escapeHtml(bd.name || "未命名画板") +
            '</span><span class="bd-count">' +
            (bd.cards ? bd.cards.length : 0) +
            "</span></div>";
          /* 展开后把这块画板自己的分组挂在下面，缩进一级 */
          if (bd.groupsOpen) {
            if (!groups.length) {
              html +=
                '<div class="block-item board-group is-empty" data-depth="' +
                (depth + 1) +
                '" style="--depth:' +
                (depth + 1) +
                '">这个画板还没有分组</div>';
            }
            groups.forEach((g) => {
              html +=
                '<div class="block-item board-group" data-bgboard="' +
                bd.id +
                '" data-bgid="' +
                g.id +
                '" data-depth="' +
                (depth + 1) +
                '" data-press="standard" style="--depth:' +
                (depth + 1) +
                '">' +
                '<span class="bi-name"><i class="bi-dot" style="background:' +
                (g.color || "#999") +
                '"></i><span class="g-name bi-label" contenteditable="false" data-gname="' +
                g.id +
                '">' +
                escapeHtml(g.name || "未命名分组") +
                '</span></span><span class="bi-count">' +
                g.memberIds.length +
                " 张</span></div>";
            });
          }
        });
    };
    walk("", 0);
    if (!html) html = '<div class="board-empty">还没有画板</div>';
    list.innerHTML = html;
  }

  function clearDropMarks() {
    const list = document.querySelector("#boardList");
    if (!list) return;
    list.classList.remove("is-drop-root");
    list.querySelectorAll(".is-drop").forEach((el) => el.classList.remove("is-drop"));
  }

  /* ── 左右面板宽度：拖交界处调，宽度记在本地 ─────── */
  const PANEL_MIN_W = 180;
  const PANEL_MAX_W = 560;

  function setPanelWidth(side, w, persist) {
    const px = Math.round(Math.max(PANEL_MIN_W, Math.min(PANEL_MAX_W, w)));
    document.documentElement.style.setProperty(
      side === "left" ? "--panel-w-left" : "--panel-w-right",
      px + "px"
    );
    if (!persist) return;
    try {
      localStorage.setItem("fc.panelW." + side, String(px));
    } catch (err) {
      /* 存不下就算了 */
    }
  }

  function restorePanelWidths() {
    ["left", "right"].forEach((side) => {
      let v = 0;
      try {
        v = parseFloat(localStorage.getItem("fc.panelW." + side) || "0");
      } catch (err) {
        v = 0;
      }
      if (v > 0) setPanelWidth(side, v, false);
    });
  }

  /* 把某个收藏夹的祖先链全部展开 */
  function expandAncestors(folderId) {
    let cur = S.folderById(folderId || "");
    let guard = 0;
    while (cur && guard < 40) {
      if (cur.collapsed) cur.collapsed = false;
      cur = S.folderById(cur.parentId || "");
      guard += 1;
    }
  }

  function staggerCards() {
    if (window.Motion) Motion.stagger(B.els.layerCards, ".card", { max: 30 });
  }

  function switchBoard(id) {
    const prevIdx = S.state.boards.findIndex((x) => x.id === S.state.activeBoardId);
    const nextIdx = S.state.boards.findIndex((x) => x.id === id);
    S.state.activeBoardId = id;
    S.state.selection = [];
    const bd = b();
    /* 切到被折叠收藏夹里的画板时，把祖先展开，不然侧栏里看不见它 */
    expandAncestors(bd.folderId);
    B.setView(bd.view || { x: 80, y: 60, scale: 1 });
    B.render();
    /* 换画板之后把这一板存过的封面读回来，原链接过期也还看得见 */
    if (window.Covers) hydrateCovers();
    renderBoardSelect();
    renderSidebars();
    renderInspector();
    updateEmptyTip();
    if (window.Motion) {
      Motion.pageEnter(viewport, nextIdx >= prevIdx ? 1 : -1);
      staggerCards();
    }
    S.save();
  }

  function wireUI() {
    B.els.layerEdges.addEventListener(
      "pointerdown",
      (e) => {
        if (e.target.closest("[data-edge]")) e.stopPropagation();
      },
      true
    );

    B.els.layerEdges.addEventListener("contextmenu", (e) => {
      const hit = e.target.closest("[data-edge]");
      if (!hit) return;
      e.preventDefault();
      e.stopPropagation();
      showEdgeMenu(e.clientX, e.clientY, hit.dataset.edge);
    });

    document.querySelector("#boardSelect").addEventListener("change", (e) => {
      switchBoard(e.target.value);
    });

    document.querySelector("#newBoardBtn").addEventListener("click", () => {
      S.newBoard();
      switchBoard(S.state.activeBoardId);
    });

    document.querySelector("#emptyPasteBtn").addEventListener("click", () => {
      setTab("paste");
      pasteInput.focus();
    });

    document.querySelector("#exportBtn").addEventListener("click", exportBoard);
    jsonExport.addEventListener("click", exportBoard);

    /* 三通道导航 */
    rightTabs.addEventListener("click", (e) => {
      const tab = e.target.closest(".tab");
      if (tab) setTab(tab.dataset.tab);
    });

    /* ① 粘贴视频链接 */
    pasteGo.addEventListener("click", doPaste);
    /* 去重开关：点胶柄或点文字都能切换，状态记在本地 */
    const toggleDedup = () => {
      dedupOn = !dedupOn;
      try {
        localStorage.setItem(DEDUP_KEY, dedupOn ? "1" : "0");
      } catch (err) {
        /* 存不了也无所谓，这一次用当前值 */
      }
      renderDedup();
      flashHint(dedupOn ? "已开启禁止重复导入" : "已允许重复导入");
    };
    document.querySelector("#dedupToggle").addEventListener("click", toggleDedup);
    document.querySelector(".dedup-row .switch-label").addEventListener("click", toggleDedup);
    renderDedup();
    const ccClear = document.querySelector("#ccClear");
    if (ccClear && window.Covers) {
      ccClear.addEventListener("click", async () => {
        ccClear.disabled = true;
        await window.Covers.clear();
        ccClear.disabled = false;
        B.render();
        renderCoverCache();
        flashHint("本机存的封面已清掉，卡片会重新去网上取图");
      });
    }
    pasteInput.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        doPaste();
      }
    });

    /* ② 扩展采集视频 */
    inboxPlace.addEventListener("click", placeInbox);
    inboxClear.addEventListener("click", () => setInbox([]));

    /* ③ JSON 导入 */
    jsonPick.addEventListener("click", () => {
      pendingImageAt = null;
      fileInput.accept = "application/json,.json";
      fileInput.multiple = false;
      fileInput.click();
    });
    dropZone.addEventListener("dragover", (e) => {
      e.preventDefault();
      dropZone.classList.add("over");
    });
    dropZone.addEventListener("dragleave", () => dropZone.classList.remove("over"));
    dropZone.addEventListener("drop", (e) => {
      e.preventDefault();
      dropZone.classList.remove("over");
      const f = e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) readJsonFile(f);
    });

    /* 浮动工具条 */
    floatBar.addEventListener("click", (e) => {
      const sw = e.target.closest("[data-fbcolor]");
      if (sw) {
        const kind = sw.dataset.kind || sw.closest(".fb-grid").dataset.kind;
        const ids =
          kind === "group"
            ? S.state.selection.filter((id) => groupById(id))
            : S.state.selection.filter((id) => cardById(id));
        /* 选完就收工：跟左栏一样，色卡和工具条一起消失 */
        fbColorOpen = false;
        floatBarPinned = false;
        setColors(kind, ids, sw.dataset.fbcolor);
        floatBar.hidden = true;
        renderInspector();
        return;
      }
      const btn = e.target.closest("[data-act]");
      if (!btn) return;
      const act = btn.dataset.act;
      if (act === "group") groupSelection();
      else if (act === "copy") {
        copySelection();
        flashHint("已复制 " + S.state.selection.length + " 张卡，右键空白处可粘贴");
        renderInspector();
      } else if (act === "paste") pasteCards();
      else if (act === "fsup") bumpCardFont(0.1);
      else if (act === "fsdown") bumpCardFont(-0.1);
      else if (act === "delete") deleteSelection();
      else if (act === "connect") startConnect(selRef());
      else if (act === "reveal") revealSelectedCover();
      else if (act === "rename") {
        renameCard(S.state.selection[0]);
      } else if (act === "renamegroup") {
        editGroupNameInline(S.state.selection[0], "canvas");
      } else if (act === "color" || act === "cardcolor") {
        fbColorOpen = !fbColorOpen;
        renderInspector();
      }
    });

    /* 右键卡片 / 分组 → 弹出竖条工具 */
    [
      ["card", B.els.layerCards],
      ["group", B.els.layerGroups],
    ].forEach((pair) => {
      const kind = pair[0];
      const layer = pair[1];
      if (!layer) return;

      layer.addEventListener(
        "contextmenu",
        (e) => {
          /* 板内画的连线、板内块、板内空白都是卡片里的独立操作对象，右键要出它们
             自己的菜单，不能被卡片的菜单抢走（那条「删除」删的是整块板） */
          if (
            e.target.closest(
              "[data-wire], [data-blk], .pp-body, .dg-body, .rt-body, .nv-body, .gt-body, .gt-rows, .ls-body"
            )
          )
            return;
          const el = e.target.closest("[data-id]");
          if (!el) return;
          /* 逻辑板里那块空白工作区当成画布本身，右键出画布菜单 */
          if (e.target.closest(".lb-work")) return;
          e.preventDefault();
          e.stopPropagation();
          const id = el.dataset.id;
          if (S.state.selection.indexOf(id) === -1) setSelection([id], false);
          floatBarPinned = true;
          floatBarAt = { x: e.clientX, y: e.clientY };
          renderInspector();
        },
        true
      );

      layer.addEventListener(
        "pointerdown",
        (e) => {
          if (!pendingConnect) return;
          const el = e.target.closest("[data-id]");
          if (!el) return;
          e.preventDefault();
          e.stopPropagation();
          completeConnect({ type: kind, id: el.dataset.id });
        },
        true
      );
    });

    /* 点空白或按 Esc 收起 */
    document.addEventListener(
      "pointerdown",
      (e) => {
        if (floatBar.hidden) return;
        if (floatBar.contains(e.target)) return;
        floatBarPinned = false;
        floatBar.hidden = true;
      },
      true
    );

    window.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      if (pendingConnect) {
        cancelConnect();
        return;
      }
      if (floatBarPinned) {
        floatBarPinned = false;
        floatBar.hidden = true;
      }
    });

    document.querySelectorAll("[data-collapse]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const panel = document.querySelector("#" + btn.dataset.collapse);
        panel.classList.toggle("collapsed");
        requestAnimationFrame(() => B.applyView());
      });
    });

    /* 左右面板交界处的拖拽条：横向拖动改宽度 */
    restorePanelWidths();
    [
      ["left", "#panelLeft"],
      ["right", "#panelRight"],
    ].forEach(([side, sel]) => {
      const panel = document.querySelector(sel);
      const gripEl = panel ? panel.querySelector(".panel-grip") : null;
      if (!panel || !gripEl) return;
      gripEl.addEventListener("pointerdown", (e) => {
        if (panel.classList.contains("collapsed")) return;
        e.preventDefault();
        e.stopPropagation();
        const startX = e.clientX;
        const startW = panel.getBoundingClientRect().width;
        document.body.classList.add("panel-resizing");
        const move = (ev) => {
          const dx = ev.clientX - startX;
          setPanelWidth(side, side === "left" ? startW + dx : startW - dx, false);
        };
        const up = () => {
          document.body.classList.remove("panel-resizing");
          document.removeEventListener("pointermove", move);
          document.removeEventListener("pointerup", up);
          setPanelWidth(side, panel.getBoundingClientRect().width, true);
          B.applyView();
        };
        document.addEventListener("pointermove", move);
        document.addEventListener("pointerup", up);
      });
    });

    /* 左侧画板树：点切换、点收藏夹收展、右键菜单、拖拽归位 */
    const boardList = document.querySelector("#boardList");
    const boardAdd = document.querySelector("#boardAddBtn");
    const folderAdd = document.querySelector("#folderAddBtn");
    if (boardAdd) {
      boardAdd.addEventListener("click", (e) => {
        e.stopPropagation();
        /* 建在“当前画板所在的那个收藏夹”里，省一次拖拽 */
        const cur = b();
        S.newBoard(undefined, (cur && cur.folderId) || "");
        switchBoard(S.state.activeBoardId);
      });
    }
    if (folderAdd) {
      folderAdd.addEventListener("click", (e) => {
        e.stopPropagation();
        const r = folderAdd.getBoundingClientRect();
        createFolder("", r.left - 30, r.bottom + 6);
      });
    }
    if (boardList) {
      boardList.addEventListener("click", (e) => {
        /* 画板下面挂着的分组：先切到那个画板，再定位到分组 */
        const gEl = e.target.closest("[data-bgid]");
        if (gEl) {
          if (gEl.querySelector(".live-edit")) return;
          const bid = gEl.dataset.bgboard;
          if (bid !== S.state.activeBoardId) switchBoard(bid);
          const bd = S.state.boards.find((x) => x.id === bid);
          const g = bd && (bd.groups || []).find((x) => x.id === gEl.dataset.bgid);
          if (!g) return;
          const rect = B.groupBounds(g, bd);
          if (rect) B.fitRect(rect, 1);
          flashCards(g.memberIds || []);
          return;
        }
        /* 点箭头：展开 / 收起这块画板的分组，顺带切过去 */
        const caret = e.target.closest("[data-bdopen]");
        if (caret) {
          const bd = S.state.boards.find((x) => x.id === caret.dataset.bdopen);
          if (!bd) return;
          bd.groupsOpen = !bd.groupsOpen;
          S.save();
          if (bd.id !== S.state.activeBoardId) switchBoard(bd.id);
          else renderBoardList();
          return;
        }
        const folderEl = e.target.closest("[data-folder]");
        if (folderEl) {
          /* 点收藏夹这一行就是收 / 展，不切画板 */
          const f = S.folderById(folderEl.dataset.folder);
          if (!f) return;
          f.collapsed = !f.collapsed;
          S.save();
          renderBoardList();
          return;
        }
        const item = e.target.closest("[data-board]");
        if (item) {
          const id = item.dataset.board;
          const bd = S.state.boards.find((x) => x.id === id);
          if (id !== S.state.activeBoardId) {
            /* 点别的画板：切过去并把它自己的分组展开 */
            if (bd) bd.groupsOpen = true;
            S.save();
            switchBoard(id);
          } else if (bd) {
            /* 已经是当前画板：再点一下就是收起 / 展开分组 */
            bd.groupsOpen = !bd.groupsOpen;
            S.save();
            renderBoardList();
          }
        }
      });
      boardList.addEventListener("contextmenu", (e) => {
        const folderEl = e.target.closest("[data-folder]");
        if (folderEl) {
          e.preventDefault();
          e.stopPropagation();
          showFolderMenu(e.clientX, e.clientY, folderEl.dataset.folder);
          return;
        }
        const item = e.target.closest("[data-board]");
        if (!item) return;
        e.preventDefault();
        e.stopPropagation();
        showBoardMenu(e.clientX, e.clientY, item.dataset.board);
      });

      /* 拖拽：落在收藏夹上就是放进去，落在空白处就是回根层 */
      boardList.addEventListener("dragstart", (e) => {
        const row = e.target.closest("[data-board], [data-folder]");
        if (!row) return;
        dragItem = row.dataset.board
          ? { kind: "board", id: row.dataset.board }
          : { kind: "folder", id: row.dataset.folder };
        try {
          e.dataTransfer.setData("text/plain", dragItem.kind + ":" + dragItem.id);
        } catch (err) {
          /* 个别环境不让写剪贴板，落点判断靠内存里的 dragItem 就够 */
        }
        e.dataTransfer.effectAllowed = "move";
        row.classList.add("is-dragging");
      });
      boardList.addEventListener("dragend", (e) => {
        const row = e.target.closest("[data-board], [data-folder]");
        if (row) row.classList.remove("is-dragging");
        dragItem = null;
        dropKey = "";
        clearDropMarks();
      });
      boardList.addEventListener("dragover", (e) => {
        if (!dragItem) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        const folderEl = e.target.closest("[data-folder]");
        const key = folderEl ? folderEl.dataset.folder : "__root__";
        if (key === dropKey) return;
        dropKey = key;
        clearDropMarks();
        if (folderEl) folderEl.classList.add("is-drop");
        else boardList.classList.add("is-drop-root");
      });
      boardList.addEventListener("dragleave", (e) => {
        if (boardList.contains(e.relatedTarget)) return;
        dropKey = "";
        clearDropMarks();
      });
      boardList.addEventListener("drop", (e) => {
        if (!dragItem) return;
        e.preventDefault();
        const folderEl = e.target.closest("[data-folder]");
        const target = folderEl ? folderEl.dataset.folder : "";
        const it = dragItem;
        dragItem = null;
        dropKey = "";
        clearDropMarks();
        if (it.kind === "board") {
          if (S.moveBoard(it.id, target)) renderBoardSelect();
        } else if (S.moveFolder(it.id, target)) {
          renderBoardSelect();
        }
      });
    }

    /* 分组列表：右键变色 / 重命名 / 删除 */
    const groupNavEl = document.querySelector("#groupNav");
    if (groupNavEl) {
      groupNavEl.addEventListener("contextmenu", (e) => {
        const item = e.target.closest("[data-gid]");
        if (!item) return;
        e.preventDefault();
        e.stopPropagation();
        showGroupMenu(e.clientX, e.clientY, item.dataset.gid, "panel");
      });
    }

    /* 站内输入框：确定 / 取消 / Enter / Esc */
    const ieBox = document.querySelector("#inlineEdit");
    const ieInput = document.querySelector("#ieInput");
    if (ieBox && ieInput) {
      ieBox.addEventListener("click", (e) => {
        const act2 = e.target.closest("[data-ie]");
        if (!act2) return;
        if (act2.dataset.ie === "ok") commitInline();
        else closeInline();
      });
      ieInput.addEventListener("keydown", (e) => {
        e.stopPropagation();
        if (e.key === "Enter") {
          e.preventDefault();
          commitInline();
        } else if (e.key === "Escape") {
          e.preventDefault();
          closeInline();
        }
      });
      document.addEventListener(
        "pointerdown",
        (e) => {
          if (ieBox.hidden) return;
          if (e.target.closest("#inlineEdit")) return;
          closeInline();
        },
        true
      );
    }

    /* 色卡：点一个颜色就套上去，点外面收起 */
    const colorPop = document.querySelector("#colorPop");
    if (colorPop) {
      colorPop.addEventListener("click", (e) => {
        const sw = e.target.closest("[data-color]");
        if (sw) applyColor(sw.dataset.color);
      });
      document.addEventListener(
        "pointerdown",
        (e) => {
          if (colorPop.hidden) return;
          if (
            e.target.closest("#colorPop") ||
            e.target.closest(".fb-color") ||
            e.target.closest('[data-act="groupcolor"]')
          )
            return;
          closeColorPop();
        },
        true
      );
    }

    /* 可折叠的标题：点一下收起 / 展开，状态记在本地 */
    const wireFoldable = (headId, bodyId, key) => {
      const head = document.querySelector(headId);
      const body = document.querySelector(bodyId);
      if (!head || !body) return;
      const apply = (collapsed) => {
        body.hidden = collapsed;
        head.classList.toggle("is-collapsed", collapsed);
        try {
          localStorage.setItem(key, collapsed ? "1" : "0");
        } catch (err) {
          /* 存不下就算了 */
        }
      };
      let saved = "0";
      try {
        saved = localStorage.getItem(key) || "0";
      } catch (err) {
        saved = "0";
      }
      apply(saved === "1");
      head.addEventListener("click", () => apply(!body.hidden));
    };
    wireFoldable("#boardHead", "#boardList", "fc.boardCollapsed");
    wireFoldable("#thinkHead", "#thinkBody", "fc.thinkCollapsed");
    wireFoldable("#thinkListHead", "#thinkList", "fc.thinkListCollapsed");
    wireFoldable("#stickerHead", "#stickerBody", "fc.stickerCollapsed");
    renderStickerGrid();
    renderThinkNew();

    /* 右栏字号：－ / ＋ / 恢复 */
    const cpBox = document.querySelector("#cardProps");
    if (cpBox) {
      cpBox.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-fs]");
        if (btn) {
          bumpCardFont(Number(btn.dataset.fs) * 0.1);
          return;
        }
        if (e.target.closest("#fsReset")) resetCardFont();
      });
    }

    /* 鼠标停在卡片文字上，Ctrl + 滚轮直接改字号（不用先选中） */
    let fsHintAt = 0;
    B.els.layerCards.addEventListener(
      "wheel",
      (e) => {
        if (!e.ctrlKey) return;
        const box = e.target.closest ? e.target.closest(".card") : null;
        if (!box) return;
        const card = cardById(box.dataset.id);
        if (!card || (card.type !== "text" && card.type !== "video")) return;
        /* 必须先是选中状态，光把鼠标放上去不算 */
        if (S.state.selection.indexOf(card.id) < 0) return;
        /* 挡在画布缩放前面：这里滚轮只改字号 */
        e.preventDefault();
        e.stopPropagation();
        const cur = card.fs || 1;
        const next = Math.round(Math.min(3, Math.max(0.6, cur + (e.deltaY < 0 ? 0.1 : -0.1))) * 10) / 10;
        if (next === cur) return;
        card.fs = next;
        box.style.setProperty("--fs", next);
        renderCardProps();
        S.save();
        const now = Date.now();
        if (now - fsHintAt > 260) {
          fsHintAt = now;
          flashHint("字号 " + Math.round(next * 100) + "%");
        }
      },
      { passive: false }
    );

    document.querySelectorAll("[data-zoom]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const v = B.getView();
        const cx = window.innerWidth / 2;
        const cy = window.innerHeight / 2;
        if (btn.dataset.zoom === "in") B.zoomAt(cx, cy, 1.2);
        else if (btn.dataset.zoom === "out") B.zoomAt(cx, cy, 1 / 1.2);
        else B.fitAll();
        const nv = B.getView();
        b().view = { x: nv.x, y: nv.y, scale: nv.scale };
        S.save();
      });
    });

    /* 视口或卡片位置变化时，同步浮动工具条 */
    let fbRaf = 0;
    const syncFloatBar = () => {
      if (!S.state.selection.length) return;  // 没选中就别做无谓的布局读取
      if (fbRaf) return;
      fbRaf = requestAnimationFrame(() => {
        fbRaf = 0;
        placeFloatBar();
      });
    };
    if (worldEl) {
      new MutationObserver(syncFloatBar).observe(worldEl, {
        attributes: true,
        attributeFilter: ["style"],
      });
    }
    new MutationObserver(syncFloatBar).observe(B.els.layerCards, {
      attributes: true,
      attributeFilter: ["style"],
      subtree: true,
    });
    window.addEventListener("resize", syncFloatBar);

    updateExtStatus();
    watchExt();
    renderInbox();
    setTab("paste");

    /* 桌面版才有本地接收端口：网页版那条「扩展已连接」在这儿永远连不上，换成端口状态 */
    if (hasSvc) {
      svcBox.hidden = false;
      if (extStatusRow) extStatusRow.hidden = true;
      if (window.FCDesktop.onServiceQueue) window.FCDesktop.onServiceQueue(takeSvcItems);
      svcRestart.addEventListener("click", onSvcRestart);
      refreshSvc();
      setInterval(refreshSvc, 2000);
    } else {
      if (webBox) webBox.hidden = false;
      if (extStatusRow) extStatusRow.hidden = true;
      if (webRecheck) webRecheck.addEventListener("click", onWebRecheck);
    }
  }

  function exportBoard() {
    const cur = b();
    const data = JSON.stringify(
      {
        name: cur.name,
        cards: cur.cards,
        groups: cur.groups,
        edges: cur.edges,
        hiddenBatches: cur.hiddenBatches || [],
      },
      null,
      2
    );
    const blob = new Blob([data], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = cur.name.replace(/\s/g, "-") + ".json";
    a.click();
    URL.revokeObjectURL(a.href);
  }

  /* ── 封面自动归档：卡片一进来就把图存到本地，不用点任何按钮 ── */
  const COVER_FAIL_KEY = "fc.coverFail";
  const COVER_FAIL_WAIT = 6 * 3600 * 1000;
  let coverJobRunning = false;
  let coverArchived = 0;

  function coverFailMap() {
    try {
      const raw = JSON.parse(localStorage.getItem(COVER_FAIL_KEY) || "{}");
      return raw && typeof raw === "object" ? raw : {};
    } catch (err) {
      return {};
    }
  }

  function markCoverFail(id) {
    if (!id) return;
    const map = coverFailMap();
    map[id] = Date.now();
    const now = Date.now();
    Object.keys(map).forEach((k) => {
      if (now - map[k] > 24 * 3600 * 1000) delete map[k];
    });
    try {
      localStorage.setItem(COVER_FAIL_KEY, JSON.stringify(map));
    } catch (err) {
      /* 存不下就算了，最多下次再多试一遍 */
    }
  }

  /* 还是网络地址、且最近没失败过的卡片 */
  function pendingCoverCards(limit) {
    const fails = coverFailMap();
    const now = Date.now();
    const out = [];
    b().cards.forEach((c) => {
      if (c.type === "text") return;
      if (!/^https?:/i.test(String(c.cover || ""))) return;
      /* 网页版本机已经有这张图了，不用再取 */
      if (window.Covers && window.Covers.has(c.cover)) return;
      if (fails[c.id] && now - fails[c.id] < COVER_FAIL_WAIT) return;
      out.push(c);
    });
    return limit ? out.slice(0, limit) : out;
  }

  async function archivePendingCovers() {
    if (coverJobRunning) return;
    const batch = pendingCoverCards(24);
    if (!batch.length) return;
    coverJobRunning = true;
    let ok = 0;
    try {
      if (window.FCDesktop && window.FCDesktop.localizeCovers) {
        const res = await window.FCDesktop.localizeCovers(
          batch.map((c) => ({
            id: c.id,
            url: c.url || "",
            title: c.title || "",
            cover: c.cover,
            type: c.type,
          }))
        );
        if (res && res.ok) {
          (res.files || []).forEach((f) => {
            const card = b().cards.find((c) => c.id === f.id);
            if (!card) return;
            card.coverSource = card.cover;
            card.cover = f.file;
            if (f.ratio) card.ratio = f.ratio;
            ok += 1;
          });
          (res.failed || []).forEach((f) => markCoverFail(f.id));
        }
      } else if (window.Covers) {
        /* 网页版：图只存进浏览器本机缓存，画板本身一点没变胖。
           一次 3 张，批与批之间停一下，别一口气猛拉。 */
        for (let i = 0; i < batch.length; i += 3) {
          await Promise.all(
            batch.slice(i, i + 3).map((card) =>
              window.Covers.save(card.cover)
                .then(() => {
                  ok += 1;
                })
                .catch(() => markCoverFail(card.id))
            )
          );
          if (i + 3 < batch.length) await new Promise((r) => setTimeout(r, 240));
        }
      } else {
        for (let i = 0; i < batch.length; i++) {
          const card = batch[i];
          try {
            const got = await coverToDataUrl(card.cover);
            card.coverSource = String(card.cover);
            card.cover = got.dataUrl;
            card.ratio = got.ratio;
            ok += 1;
          } catch (err) {
            markCoverFail(card.id);
          }
          if (i && i % 6 === 0) await new Promise((r) => setTimeout(r, 40));
        }
      }
      if (ok) {
        coverArchived += ok;
        if (window.Covers) {
          /* 缓存是新存的一张图，画板数据没动，把已经画出来的卡片换成本地图就行 */
          applyCachedCovers();
          renderCoverCache();
        } else {
          S.save();
          B.render();
          renderSidebars();
        }
      }
    } finally {
      coverJobRunning = false;
    }
  }

  /* 已经画在屏幕上的卡片，封面能换成本地图的直接换，不整块重画 */
  function applyCachedCovers() {
    if (!window.Covers) return;
    let broken = 0;
    b().cards.forEach((c) => {
      if (!/^https?:/i.test(String(c.cover || ""))) return;
      const local = window.Covers.src(c.cover);
      if (!local) return;
      const el = elOfCard(c.id);
      const holder = el ? el.querySelector(".cover") : null;
      if (!holder) return;
      const img = holder.querySelector("img");
      if (!img) {
        /* 已经掉成「封面丢了」的占位块了，整张卡重画才补得回来 */
        broken += 1;
        return;
      }
      if (img.getAttribute("src") !== local) img.src = local;
    });
    if (broken) B.render();
  }

  /* 页面打开 / 切画板时，把库里存过的封面读回内存 */
  async function hydrateCovers() {
    if (!window.Covers) return;
    const cur = b();
    if (!cur) return;
    const urls = cur.cards.map((c) => c.cover).filter((u) => /^https?:/i.test(String(u || "")));
    if (!urls.length) return;
    if (await window.Covers.hydrate(urls)) applyCachedCovers();
  }

  /* 右栏的「封面缓存 12.3 MB」那一行 */
  async function renderCoverCache() {
    const row = document.querySelector("#coverCacheRow");
    if (!row) return;
    if (!window.Covers) {
      row.hidden = true;
      return;
    }
    row.hidden = false;
    const label = document.querySelector("#ccSize");
    if (!label) return;
    const s = await window.Covers.stats();
    if (!s.count) label.textContent = "还没有";
    else label.textContent = s.count + " 张 · " + (s.bytes / 1048576).toFixed(1) + " MB";
  }

  function startCoverArchiver() {
    const tick = async () => {
      if (document.hidden) return;
      /* 正在拖 / 缩放时别抢主线程 */
      if (viewport.classList.contains("is-interacting")) return;
      await hydrateCovers();
      if (pendingCoverCards(1).length) archivePendingCovers();
    };
    setTimeout(tick, 1200);
    setInterval(tick, 4000);
  }

  /* ── 下载封面：桌面版交给主进程，网页版在页面里转 base64 ── */
  async function saveCoversLocally() {
    if (window.FCDesktop && window.FCDesktop.localizeCovers) {
      return saveCoversViaMain();
    }
    return saveCoversInPage();
  }

  /* 网页版：抖音封面带 Access-Control-Allow-Origin，所以能跨域读进 canvas，
     缩到 420px 宽存成 webp 的 dataURL 塞进画板。以后断网、链接过期都还在。 */
  function coverToDataUrl(url) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.referrerPolicy = "no-referrer";
      img.onload = () => {
        try {
          const maxW = 420;
          const scale = Math.min(1, maxW / img.naturalWidth);
          const w = Math.max(1, Math.round(img.naturalWidth * scale));
          const h = Math.max(1, Math.round(img.naturalHeight * scale));
          const cv = document.createElement("canvas");
          cv.width = w;
          cv.height = h;
          cv.getContext("2d").drawImage(img, 0, 0, w, h);
          const dataUrl = cv.toDataURL("image/webp", 0.72);
          if (!dataUrl || dataUrl.length < 200) throw new Error("空图");
          resolve({ dataUrl: dataUrl, ratio: Math.round((h / w) * 1000) / 1000 });
        } catch (err) {
          reject(err);
        }
      };
      img.onerror = () => reject(new Error("读不到图"));
      img.src = url;
    });
  }

  async function saveCoversInPage() {
    const btn = document.querySelector("#coverSave");
    const pending = b().cards.filter(
      (c) => c.type !== "text" && /^https?:/i.test(String(c.cover || ""))
    );
    if (!pending.length) {
      flashHint("没有要打包的封面，现在都是画板里的图了");
      return;
    }
    const label = btn ? btn.textContent : "";
    if (btn) btn.disabled = true;
    let done = 0;
    let failed = 0;
    let bytes = 0;
    flashHint("正在把 " + pending.length + " 张封面收进画板，别关页面…");

    for (let i = 0; i < pending.length; i += 3) {
      const slice = pending.slice(i, i + 3);
      await Promise.all(
        slice.map(async (card) => {
          try {
            const got = await coverToDataUrl(card.cover);
            card.coverSource = String(card.cover);
            card.cover = got.dataUrl;
            card.ratio = got.ratio;
            bytes += got.dataUrl.length;
            done += 1;
          } catch (err) {
            failed += 1;
          }
          if (btn) btn.textContent = "已存 " + (done + failed) + "/" + pending.length;
        })
      );
      /* 每 30 张落一次盘，别等全跑完才存 */
      if ((i + 3) % 30 === 0) S.save();
      await new Promise((r) => setTimeout(r, 60));
    }

    S.save();
    B.render();
    renderSidebars();
    staggerCards();
    if (btn) {
      btn.disabled = false;
      btn.textContent = label || "封面存到本地";
    }
    flashHint(
      "封面已收进画板 " + done + " 张（约 " + Math.round(bytes / 1024 / 1024 * 10) / 10 + " MB）" +
        (failed ? " · " + failed + " 张失败，多半是链接已经过期" : "")
    );
  }

  async function saveCoversViaMain() {
    const pending = b().cards.filter(
      (c) => c.type !== "text" && /^https?:/i.test(String(c.cover || ""))
    );
    if (!pending.length) {
      flashHint("没有要下载的封面，现在都是本地图了");
      return;
    }
    const btn = document.querySelector("#coverSave");
    if (btn) btn.disabled = true;
    flashHint("正在下载 " + pending.length + " 张封面，别关窗口…");
    try {
      const res = await window.FCDesktop.localizeCovers(
        pending.map((c) => ({
          id: c.id,
          url: c.url || "",
          title: c.title || "",
          cover: c.cover,
          type: c.type,
        }))
      );
      if (!res || !res.ok) {
        flashHint("下载没成功：" + ((res && res.error) || "未知错误"));
        return;
      }
      const files = res.files || [];
      files.forEach((f) => {
        const card = b().cards.find((c) => c.id === f.id);
        if (!card) return;
        card.coverSource = card.cover;
        card.cover = f.file;
        if (f.ratio) card.ratio = f.ratio;
      });
      S.save();
      B.render();
      renderSidebars();
      staggerCards();
      const failed = (res.failed || []).length;
      flashHint(
        "封面已存本地 " + files.length + " 张" +
          (res.skipped ? " · 复用 " + res.skipped : "") +
          (failed ? " · 失败 " + failed + " 张（多半是链接过期）" : "")
      );
    } catch (err) {
      flashHint("下载封面时报错了，再点一次试试");
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  /* ── 导入 JSON ────────────────────────────────────── */
  /* 认同一张收藏的钥匙：链接 + 标题。示例板里所有卡片共用同一个链接，
     所以还得保证这把钥匙在两边都只出现一次，才敢做「原地更新」。 */
  function cardKeyFor(c) {
    const url = String(c.url || "").trim();
    const title = String(c.title || c.text || "").trim();
    if (!url && !title) return "";
    return url + "|" + title;
  }

  function countKeys(list) {
    const map = new Map();
    list.forEach((c) => {
      const k = cardKeyFor(c);
      if (k) map.set(k, (map.get(k) || 0) + 1);
    });
    return map;
  }

  function readJsonFile(file) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(reader.result);
        const cards = Array.isArray(data) ? data : data.cards;
        if (!Array.isArray(cards)) throw new Error("格式不对");
        snapshot();

        const incoming = cards.map((c) => ({
          type: c.type || "video",
          title: c.title || "",
          author: c.author || "",
          tags: c.tags || [],
          url: c.url || "",
          cover: c.cover || "",
          coverSource: c.coverSource || "",
          ratio: c.ratio || 1.3333,
          duration: c.duration || 0,
          text: c.text || "",
          /* 入库时间跟着文件走，左侧批次才能显示「几月几号导入」 */
          addedAt: c.addedAt || Date.now(),
          /* 批次号也带着，同一份数据导到别的机器还是同一批 */
          batchId: c.batchId || "",
          /* 导出的文件里带了坐标就照原样摆回去，不能重排 */
          x: typeof c.x === "number" ? c.x : null,
          y: typeof c.y === "number" ? c.y : null,
          w: c.w || S.CARD_W,
          h: c.h || 0,
        }));

        /* 已经有的卡片只更新内容，不重复加一份 —— 这样「导出 → 本地化封面 → 导回」是原地升级 */
        const byKey = new Map();
        const existing = b().cards;
        existing.forEach((c) => {
          const k = cardKeyFor(c);
          if (k && !byKey.has(k)) byKey.set(k, c);
        });
        const oldCounts = countKeys(existing);
        const newCounts = countKeys(incoming);

        const fresh = [];
        let merged = 0;
        incoming.forEach((c) => {
          const k = cardKeyFor(c);
          const unique = k && oldCounts.get(k) === 1 && newCounts.get(k) === 1;
          const old = unique ? byKey.get(k) : null;
          if (!old) {
            fresh.push(c);
            return;
          }
          merged += 1;
          ["cover", "coverSource", "title", "author", "text"].forEach((f) => {
            if (c[f]) old[f] = c[f];
          });
          if (c.tags && c.tags.length) old.tags = c.tags;
          if (c.url) old.url = c.url;
          if (c.addedAt && !old.addedAt) old.addedAt = c.addedAt;
          if (c.ratio) old.ratio = c.ratio;
          if (c.duration) old.duration = c.duration;
          if (c.w) old.w = c.w;
          if (c.h) old.h = c.h;
        });

        if (merged) S.save();

        if (fresh.length) {
          const before = b().cards.length;
          S.addCards(fresh);
          const created = b().cards.slice(before);
          const placed = created.every(
            (c) => typeof c.x === "number" && typeof c.y === "number"
          );
          if (placed) {
            /* 文件自带完整坐标，直接按原位置铺开 */
            B.render();
            const rect = B.unionRect(created.map(B.cardRect));
            if (rect && rect.w) B.fitRect(rect, 0.92);
            const v = B.getView();
            b().view = { x: v.x, y: v.y, scale: v.scale };
          } else {
            placeNewCards(created);
          }
          showImportToast(created.map((c) => c.id));
        } else if (merged) {
          B.render();
        }

        renderSidebars();
        renderInspector();
        updateEmptyTip();
        staggerCards();
        if (merged && fresh.length) {
          flashHint("更新 " + merged + " 张 · 新增 " + fresh.length + " 张");
        } else if (merged) {
          flashHint("已更新 " + merged + " 张卡片的内容");
        } else {
          flashHint("已导入 " + fresh.length + " 张卡片");
        }
      } catch (err) {
        flashHint("这个文件读不出来，需要 JSON 格式");
      }
    };
    reader.readAsText(file);
  }

  fileInput.addEventListener("change", () => {
    const file = fileInput.files && fileInput.files[0];
    if (!file) return;
    if (fileInput.accept.indexOf("json") !== -1) {
      readJsonFile(file);
      fileInput.value = "";
      fileInput.accept = "image/*";
      fileInput.multiple = true;
    }
  });

  /* ── 启动 ─────────────────────────────────────────── */
  function firstPaint() {
    const cur = b();
    if (!cur) return;
    B.setView(cur.view || { x: 80, y: 60, scale: 0.6 });
    B.render();
    renderBoardSelect();
    renderSidebars();
    renderInspector();
    updateEmptyTip();
    staggerCards();
  }

  async function boot() {
    B.mount();
    S.seed();
    firstPaint();
    wireUI();
    window.__FC_SAVE_COVERS__ = saveCoversLocally;
    startCoverArchiver();

    /* 取示例画板：单文件/桌面版读内联的 FCSeed，网页版按相对路径取 seed/board.json */
    async function loadSeedData() {
      if (window.FCSeed && Array.isArray(window.FCSeed.cards)) return window.FCSeed;
      if (!/^https?:$/.test(location.protocol)) return null;
      try {
        const res = await fetch("seed/board.json", { cache: "no-store" });
        if (res.ok) return await res.json();
      } catch (err) {
        return null;
      }
      return null;
    }

    let loaded = false;
    try {
      loaded = await S.init();
    } catch (err) {
      console.error("init failed", err);
      loaded = false;
    }

    /* 示例画板空着（首次打开 / 数据缺失 / 被清过）就灌一次 */
    const demoBoard = S.state.boards.find((x) => x.id === "board_demo");
    if (!loaded || !demoBoard || !demoBoard.cards.length) {
      const seed = await loadSeedData();
      if (seed) {
        S.loadSeed(seed);
        firstPaint();
        flashHint("已加载示例画板");
        renderCoverCache();
        return;
      }
    }

    if (loaded && window.Covers) {
      /* 网页版：先把本机存过的封面读回内存，首屏就直接用本地图 */
      try {
        await hydrateCovers();
      } catch (err) {
        console.error("hydrate covers failed", err);
      }
    }
    firstPaint();
    renderCoverCache();
  }

  boot();
})();
