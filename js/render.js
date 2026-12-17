/* render.js — 视图变换与渲染 */
(function () {
  "use strict";

  const S = window.Store;
  const NS = "http://www.w3.org/2000/svg";

  const els = {};
  const View = { x: 0, y: 0, scale: 1 };
  let lodMin = false;

  function $(sel) {
    return document.querySelector(sel);
  }

  function mount() {
    els.viewport = $("#viewport");
    els.world = $("#world");
    els.layerGroups = $("#layerGroups");
    els.layerCards = $("#layerCards");
    els.layerEdges = $("#layerEdges");
    els.zoomValue = $("#zoomValue");

    els.layerEdges.innerHTML =
      '<defs>' +
      '<marker id="edgeArrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" markerUnits="userSpaceOnUse" orient="auto">' +
      '<path d="M1 1 L7 4 L1 7 Z" fill="#A9B0BC"></path>' +
      "</marker>" +
      '<marker id="edgeArrowOn" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" markerUnits="userSpaceOnUse" orient="auto">' +
      '<path d="M1 1 L7 4 L1 7 Z" fill="#0AB861"></path>' +
      "</marker>" +
      "</defs>" +
      '<g id="edgeG" transform="translate(12000,12000)"></g>';

    els.edgeG = $("#edgeG");
  }

  /* ── 视图 ─────────────────────────────────────────── */
  function applyView() {
    els.world.style.transform =
      "translate(" + View.x + "px," + View.y + "px) scale(" + View.scale + ")";
    const pct = Math.round(View.scale * 100) + "%";
    if (els.zoomValue.textContent !== pct) els.zoomValue.textContent = pct;
    /* 缩到 30% 以下：只画框和序号，封面图与文字先不画 */
    const nextLod = View.scale < 0.3;
    if (nextLod !== lodMin) {
      lodMin = nextLod;
      els.layerCards.classList.toggle("lod-min", lodMin);
    }
    scheduleCull();
  }

  /* ── 视口裁剪：屏幕外的卡片不参与绘制 ─────────────── */
  let cullMap = null;
  let cullRaf = 0;

  function cullNow() {
    const b = S.board();
    if (!b || !cullMap) return;
    const size = viewportSize();
    const x1 = -View.x / View.scale;
    const y1 = -View.y / View.scale;
    const x2 = x1 + size.w / View.scale;
    const y2 = y1 + size.h / View.scale;
    const pad = 260;
    for (let i = 0; i < b.cards.length; i++) {
      const card = b.cards[i];
      const entry = cullMap.get(card.id);
      if (!entry) continue;
      const h = S.cardHeight(card);
      const vis =
        !(
          card.x > x2 + pad ||
          card.x + (card.w || S.CARD_W) < x1 - pad ||
          card.y > y2 + pad ||
          card.y + h < y1 - pad
        );
      if (entry.vis !== vis) {
        entry.vis = vis;
        entry.el.style.display = vis ? "" : "none";
      }
    }
  }

  function scheduleCull() {
    if (cullRaf) return;
    cullRaf = requestAnimationFrame(() => {
      cullRaf = 0;
      cullNow();
    });
  }

  function setView(v) {
    View.x = v.x;
    View.y = v.y;
    View.scale = v.scale;
    applyView();
  }

  function getView() {
    return View;
  }

  function screenToWorld(clientX, clientY) {
    const r = els.viewport.getBoundingClientRect();
    return {
      x: (clientX - r.left - View.x) / View.scale,
      y: (clientY - r.top - View.y) / View.scale,
    };
  }

  function viewportSize() {
    const r = els.viewport.getBoundingClientRect();
    return { w: r.width, h: r.height };
  }

  /* ── 几何 ─────────────────────────────────────────── */
  function cardRect(card) {
    return { x: card.x, y: card.y, w: card.w || S.CARD_W, h: S.cardHeight(card) };
  }

  function groupBounds(group, b) {
    /* 手动拉过分组框之后，框就是框，卡片就躺在里面，不再跟着缩放 */
    if (group.rect && group.rect.w) {
      return { x: group.rect.x, y: group.rect.y, w: group.rect.w, h: group.rect.h };
    }
    const cards = group.memberIds
      .map((id) => b.cards.find((c) => c.id === id))
      .filter(Boolean);
    if (!cards.length) return null;
    let x1 = Infinity,
      y1 = Infinity,
      x2 = -Infinity,
      y2 = -Infinity;
    cards.forEach((c) => {
      const r = cardRect(c);
      x1 = Math.min(x1, r.x);
      y1 = Math.min(y1, r.y);
      x2 = Math.max(x2, r.x + r.w);
      y2 = Math.max(y2, r.y + r.h);
    });
    const PAD = 22;
    return { x: x1 - PAD, y: y1 - 14, w: x2 - x1 + PAD * 2, h: y2 - y1 + 34 };
  }

  function rectOf(ref, b) {
    if (!ref) return null;
    if (ref.type === "card") {
      const c = b.cards.find((x) => x.id === ref.id);
      return c ? cardRect(c) : null;
    }
    const g = b.groups.find((x) => x.id === ref.id);
    return g ? groupBounds(g, b) : null;
  }

  function unionRect(rects) {
    if (!rects.length) return null;
    let x1 = Infinity,
      y1 = Infinity,
      x2 = -Infinity,
      y2 = -Infinity;
    rects.forEach((r) => {
      x1 = Math.min(x1, r.x);
      y1 = Math.min(y1, r.y);
      x2 = Math.max(x2, r.x + r.w);
      y2 = Math.max(y2, r.y + r.h);
    });
    return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
  }

  /* ── 渲染：卡片 ───────────────────────────────────── */
  const PH_COLORS = ["#E4E8EE", "#E9E5F0", "#E4EDEA", "#F0E9E4", "#E6EAF2"];

  /* 色卡上的颜色是“原色”，落到卡片上要淡一档：按 70% 透明度铺在纸面上 */
  function tint(hex, alpha) {
    const m = /^#([0-9a-f]{6})$/i.exec(String(hex || "").trim());
    if (!m) return hex;
    const n = parseInt(m[1], 16);
    return (
      "rgba(" +
      ((n >> 16) & 255) +
      "," +
      ((n >> 8) & 255) +
      "," +
      (n & 255) +
      "," +
      alpha +
      ")"
    );
  }

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function fmtDur(sec) {
    if (!sec) return "";
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return m + ":" + String(s).padStart(2, "0");
  }

  const PORTS =
    '<div class="card-port port-r" data-side="r" title="拖出连线"></div>' +
    '<div class="card-port port-l" data-side="l" title="拖出连线"></div>' +
    '<div class="card-port port-t" data-side="t" title="拖出连线"></div>' +
    '<div class="card-port port-b" data-side="b" title="拖出连线"></div>';

  const ROT =
    '<div class="card-rot" title="拖动旋转"><svg viewBox="0 0 24 24" width="30" height="30" aria-hidden="true">' +
    '<path d="M6.6 16.2A7.3 7.3 0 1 1 18.6 14.4" fill="none" stroke="#2F3032" stroke-width="3.6" stroke-linecap="round"/>' +
    '<path d="M18.6 14.4l-1.4-5.4M18.6 14.4l-5.3-1.2" fill="none" stroke="#2F3032" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/>' +
    "</svg></div>";

  const RZ =
    ["n", "s", "e", "w", "ne", "nw", "se", "sw"]
      .map((d) => '<div class="card-rz rz-' + d + '" data-rz="' + d + '"></div>')
      .join("");

  function cardEl(card, index) {
    const el = document.createElement("div");
    const elH = S.cardHeight(card);
    /* 文本卡的修饰类不能叫 card-text：那个类名被内部文字区占了，
       会把 overflow 也套到卡片上，把手和连线点全被裁掉 */
    el.className = "card card-" + (card.type === "text" ? "note" : card.type);
    if (card.sticker) el.classList.add("card-sticker");
    el.dataset.id = card.id;
    el.style.left = card.x + "px";
    el.style.top = card.y + "px";
    el.style.width = (card.w || S.CARD_W) + "px";
    el.style.height = elH + "px";
    if (card.rot) el.style.transform = "rotate(" + card.rot + "deg)";
    /* 用户自己调过的字号：卡片缩放不影响它，只有工具条上的字号按钮会改 */
    if (card.fs && card.fs !== 1) el.style.setProperty("--fs", card.fs);

    /* 灵感逻辑板：一块大底板，左侧点线面体导轨 */
    if (card.type === "logicboard") return logicboardEl(card);

    /* 管线拆解板 / 结构框图卡 */
    if (card.type === "pipeline") return pipelineEl(card);
    if (card.type === "diagram") return diagramEl(card);

    /* 面积占比图 / 九格爆款拆解 */
    if (card.type === "ratio") return ratioEl(card);
    if (card.type === "nine") return nineEl(card);

    /* 系统设计板：七个固定分区的白板草稿纸 */
    if (card.type === "designboard") return designboardEl(card);

    /* 甘特图：团队 / 任务 / 时间条 + 今天红线 */
    if (card.type === "gantt") return ganttEl(card);

    /* 整理卡（行动清单 / 经验卡）内容多，走独立渲染 */
    if (card.type === "checklist" || card.type === "lesson") return sheetEl(card);

    if (card.type === "text") {
      if (card.plain) el.classList.add("card-plain");
      if (card.bg) el.style.background = tint(card.bg, 0.5);
      el.innerHTML =
        '<div class="card-inner"><div class="card-text"><div class="text-body">' +
        esc(card.text) +
        "</div></div></div>" +
        PORTS +
        RZ;
      return el;
    }

    /* 封面高度只跟卡片宽度走；卡片多出来的高度留给下面的文字区 */
    const coverH =
      card.type === "image" ? Math.max(20, elH) : Math.max(20, S.coverHeight(card));
    let coverHtml;
    let coverImg = null;
    if (card.cover) {
      coverImg = document.createElement("img");
      /* 网页版在本机存过这张封面就用本地那份，原链接过期了也还看得见 */
      coverImg.src = (window.Covers && window.Covers.src(card.cover)) || card.cover;
      coverImg.alt = "";
      coverImg.referrerPolicy = "no-referrer";
      coverImg.draggable = false;
      coverImg.addEventListener("load", () => measureCover(card, coverImg));
      coverImg.addEventListener("error", () => coverFallback(card, coverImg));
      coverHtml = '<div class="cover" style="height:' + coverH + 'px"></div>';
    } else {
      const bg = PH_COLORS[index % PH_COLORS.length];
      coverHtml =
        '<div class="cover cover-ph" style="height:' +
        coverH +
        "px;background:" +
        bg +
        '"><span class="ph-index">' +
        String(card.order + 1).padStart(2, "0") +
        '</span><span class="ph-hint">待补封面</span></div>';
    }

    let metaHtml = "";
    if (card.type === "video") {
      const title = card.title || "未命名收藏";
      const subBits = [];
      if (card.author) subBits.push('<span class="author">' + esc(card.author) + "</span>");
      if (card.duration)
        subBits.push('<span class="dot"></span><span class="dur">' + fmtDur(card.duration) + "</span>");
      const linkHtml = card.url
        ? '<a class="meta-link" href="' +
          esc(card.url) +
          '" target="_blank" rel="noreferrer" title="' +
          esc(card.url) +
          '">打开原视频 ↗</a>'
        : "";
      metaHtml =
        '<div class="meta"' +
        (card.metaColor ? ' style="background:' + tint(card.metaColor, 0.5) + '"' : "") +
        '><div class="card-title">' +
        esc(title) +
        '</div><div class="card-sub">' +
        subBits.join("") +
        "</div>" +
        linkHtml +
        "</div>";
    }

    el.innerHTML =
      '<div class="card-inner">' +
      coverHtml +
      metaHtml +
      "</div>" +
      '<button class="card-more" title="展开 / 收起">⌄</button>' +
      (card.sticker ? ROT : "") +
      PORTS +
      RZ;
    if (coverImg) {
      const holder = el.querySelector(".cover");
      if (holder) holder.appendChild(coverImg);
    }
    if ((card.title || "").length > 32) el.classList.add("has-more");
    return el;
  }

  /* 本地封面文件丢了（比如单文件版里没有 assets 目录）时换成占位块，
     不要留一个裂开的图片图标 */
  function coverFallback(card, img) {
    const holder = img.parentNode;
    if (!holder) return;
    holder.classList.add("cover-ph");
    holder.style.background = PH_COLORS[(card.order || 0) % PH_COLORS.length];
    holder.innerHTML =
      '<span class="ph-index">' +
      String((card.order || 0) + 1).padStart(2, "0") +
      '</span><span class="ph-hint">封面丢了</span>';
  }

  /* 封面加载完按原图比例重排，并把高度算在内宽上（描边会吃掉 12px 宽） */
  let ratioFixTimer = 0;

  function measureCover(card, img) {
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    if (!w || !h) return;
    /* 贴图允许四边自由拉伸，高度不跟原图比例走 */
    if (card.sticker) return;
    const ratio = Math.round((h / w) * 1000) / 1000;
    if (Math.abs(ratio - (card.ratio || 1.3333)) < 0.02) return;

    card.ratio = ratio;
    const el = els.layerCards.querySelector('.card[data-id="' + card.id + '"]');
    const cover = el ? el.querySelector(".cover") : null;
    if (cover) {
      /* 用实际量到的宽度算高度，描边已经挪到卡片外面，不再吃掉宽度 */
      const innerW = cover.clientWidth || card.w || S.CARD_W;
      const coverH = Math.round(innerW * ratio);
      cover.style.height = coverH + "px";
      el.style.height = (card.type === "image" ? coverH : coverH + S.META_H) + "px";
    }
    S.save();
    /* 分组框和连线要跟着新高重排，但不必重建卡片（否则封面会反复重载） */
    clearTimeout(ratioFixTimer);
    ratioFixTimer = setTimeout(() => {
      renderGroups();
      renderEdges();
    }, 260);
  }

  function renderCards() {
    const b = S.board();
    if (!b) return;
    const frag = document.createDocumentFragment();
    const sorted = b.cards.slice().sort((a, c) => a.order - c.order);
    cullMap = new Map();
    sorted.forEach((card, i) => {
      const el = cardEl(card, i);
      frag.appendChild(el);
      cullMap.set(card.id, { el: el, vis: true });
    });
    els.layerCards.innerHTML = "";
    els.layerCards.appendChild(frag);
    /* 板内自由画布：挂进 DOM 之后才知道真实宽高，这时候才排位和画箭头 */
    sorted.forEach((card) => {
      if (card.type !== "pipeline" && card.type !== "diagram" && card.type !== "ratio") return;
      const m = cullMap.get(card.id);
      if (m && m.el) layoutSheet(m.el, card);
    });
    els.layerCards.classList.toggle("lod-min", lodMin);
    markSelection();
    cullNow();
  }

  /* ── 渲染：分组 ───────────────────────────────────── */
  function hexToRgba(hex, a) {
    const h = hex.replace("#", "");
    const r = parseInt(h.slice(0, 2), 16);
    const g = parseInt(h.slice(2, 4), 16);
    const bl = parseInt(h.slice(4, 6), 16);
    return "rgba(" + r + "," + g + "," + bl + "," + a + ")";
  }

  function renderGroups() {
    const b = S.board();
    els.layerGroups.innerHTML = "";
    if (!b) return;
    b.groups.forEach((g) => {
      const r = groupBounds(g, b);
      if (!r) return;
      const el = document.createElement("div");
      el.className = "group";
      el.dataset.id = g.id;
      el.style.left = r.x + "px";
      el.style.top = r.y + "px";
      el.style.width = r.w + "px";
      el.style.height = r.h + "px";
      el.style.background = hexToRgba(g.color, 0.1);
      el.style.borderColor = hexToRgba(g.color, 0.45);
      el.innerHTML =
        '<div class="group-tag" data-press="standard"><span class="g-dot" style="background:' +
        g.color +
        '"></span><span class="g-name" contenteditable="false" data-gname="' +
        g.id +
        '">' +
        esc(g.name) +
        "</span><span>·</span><span>" +
        g.memberIds.length +
        "</span></div>" +
        ["r", "l", "t", "b"]
          .map((s) => '<div class="group-port gp-' + s + '" data-side="' + s + '" title="拖出连线"></div>')
          .join("") +
        ["n", "s", "e", "w", "nw", "ne", "sw", "se"]
          .map((d) => '<div class="group-rz rz-' + d + '" data-grz="' + d + '"></div>')
          .join("");
      els.layerGroups.appendChild(el);
    });
  }

  /* ── 渲染：连线 ───────────────────────────────────── */
  function sideAnchor(r, s) {
    const cx = r.x + r.w / 2;
    const cy = r.y + r.h / 2;
    if (s === "l") return { x: r.x, y: cy, nx: -1, ny: 0 };
    if (s === "r") return { x: r.x + r.w, y: cy, nx: 1, ny: 0 };
    if (s === "t") return { x: cx, y: r.y, nx: 0, ny: -1 };
    return { x: cx, y: r.y + r.h, nx: 0, ny: 1 };
  }

  function anchorPair(r1, r2) {
    const c1 = { x: r1.x + r1.w / 2, y: r1.y + r1.h / 2 };
    const c2 = { x: r2.x + r2.w / 2, y: r2.y + r2.h / 2 };
    const dx = c2.x - c1.x;
    const dy = c2.y - c1.y;
    if (Math.abs(dx) >= Math.abs(dy)) {
      return dx >= 0
        ? [
            { x: r1.x + r1.w, y: c1.y, nx: 1, ny: 0 },
            { x: r2.x, y: c2.y, nx: -1, ny: 0 },
          ]
        : [
            { x: r1.x, y: c1.y, nx: -1, ny: 0 },
            { x: r2.x + r2.w, y: c2.y, nx: 1, ny: 0 },
          ];
    }
    return dy >= 0
      ? [
          { x: c1.x, y: r1.y + r1.h, nx: 0, ny: 1 },
          { x: c2.x, y: r2.y, nx: 0, ny: -1 },
        ]
      : [
          { x: c1.x, y: r1.y, nx: 0, ny: -1 },
          { x: c2.x, y: r2.y + r2.h, nx: 0, ny: 1 },
        ];
  }

  function curvePath(p1, p2) {
    const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    const k = Math.max(28, Math.min(140, dist * 0.42));
    // 端口朝向与走线方向相反时，控制点再推远一点，避免两条曲线压成一片“叶子”
    const back1 = p1.nx * (p2.x - p1.x) + p1.ny * (p2.y - p1.y) < 0 ? 1.5 : 1;
    const back2 = p2.nx * (p1.x - p2.x) + p2.ny * (p1.y - p2.y) < 0 ? 1.5 : 1;
    const c1x = p1.x + p1.nx * k * back1;
    const c1y = p1.y + p1.ny * k * back1;
    const c2x = p2.x + p2.nx * k * back2;
    const c2y = p2.y + p2.ny * k * back2;
    return (
      "M" + p1.x + "," + p1.y + " C" + c1x + "," + c1y + " " + c2x + "," + c2y + " " + p2.x + "," + p2.y
    );
  }

  /* 同一对端口连了多条线时，沿边方向错开一点，否则几条完全重叠看不出是几条 */
  function nudgeAnchor(a, off) {
    if (!off) return a;
    const p = { x: a.x, y: a.y, nx: a.nx, ny: a.ny };
    if (Math.abs(a.nx || 0) > Math.abs(a.ny || 0)) p.y += off;
    else p.x += off;
    return p;
  }

  function renderEdges() {
    const b = S.board();
    if (!b) return;
    els.edgeG.innerHTML = "";
    const seen = new Map();
    b.edges.forEach((edge) => {
      const r1 = rectOf(edge.from, b);
      const r2 = rectOf(edge.to, b);
      if (!r1 || !r2) return;
      const [p1, p2] = anchorPair(r1, r2);
      // 从哪个端口拖出、落在哪条边，就固定连在那两条边上
      const a = edge.fromSide ? sideAnchor(r1, edge.fromSide) : p1;
      const c = edge.toSide ? sideAnchor(r2, edge.toSide) : p2;
      /* 同一条线再连一次：第二条起依次错开，能看出是多条 */
      const dupKey = [
        edge.from.type,
        edge.from.id,
        edge.to.type,
        edge.to.id,
        edge.fromSide || "",
        edge.toSide || "",
      ].join("|");
      const nth = seen.get(dupKey) || 0;
      seen.set(dupKey, nth + 1);
      const off = nth ? (nth % 2 ? 1 : -1) * Math.ceil(nth / 2) * 9 : 0;
      const d = curvePath(nudgeAnchor(a, off), nudgeAnchor(c, off));
      const hit = document.createElementNS(NS, "path");
      hit.setAttribute("d", d);
      hit.setAttribute("class", "edge-hit");
      hit.dataset.edge = edge.id;
      const path = document.createElementNS(NS, "path");
      path.setAttribute("d", d);
      path.setAttribute("class", "edge");
      path.setAttribute("marker-end", edge.color ? edgeMarker(edge.color) : "url(#edgeArrow)");
      /* 自定义颜色走内联样式：.edge 的 stroke 是 CSS 规则，
         presentation 属性压不住它 */
      if (edge.color) path.style.stroke = edge.color;
      path.dataset.edge = edge.id;
      els.edgeG.appendChild(hit);
      els.edgeG.appendChild(path);
      if (edge.label) {
        /* 标签用 foreignObject 挂在曲线中点，缩放平移跟着图形走 */
        const mid = path.getPointAtLength(path.getTotalLength() / 2);
        const fo = document.createElementNS(NS, "foreignObject");
        const W = 160;
        const H = 26;
        fo.setAttribute("x", mid.x - W / 2);
        fo.setAttribute("y", mid.y - H / 2);
        fo.setAttribute("width", W);
        fo.setAttribute("height", H);
        fo.setAttribute("class", "edge-label-fo");
        fo.dataset.edge = edge.id;
        fo.innerHTML =
          '<div xmlns="http://www.w3.org/1999/xhtml" class="edge-label-wrap">' +
          '<span class="edge-label">' +
          esc(edge.label) +
          "</span></div>";
        els.edgeG.appendChild(fo);
      }
    });
  }

  /* 连线换色时箭头也得跟着换，按颜色现造一个 marker */
  const markerCache = {};
  function edgeMarker(color) {
    const id = "edgeArrow-" + String(color).replace(/[^0-9a-f]/gi, "");
    if (markerCache[id]) return "url(#" + id + ")";
    const m = document.createElementNS(NS, "marker");
    m.setAttribute("id", id);
    m.setAttribute("viewBox", "0 0 8 8");
    m.setAttribute("refX", "7");
    m.setAttribute("refY", "4");
    m.setAttribute("markerWidth", "7");
    m.setAttribute("markerHeight", "7");
    m.setAttribute("markerUnits", "userSpaceOnUse");
    m.setAttribute("orient", "auto");
    const p = document.createElementNS(NS, "path");
    p.setAttribute("d", "M0,0 L8,4 L0,8 z");
    p.setAttribute("fill", color);
    m.appendChild(p);
    (els.edgeG.ownerSVGElement || els.edgeG).appendChild(m);
    markerCache[id] = true;
    return "url(#" + id + ")";
  }

  /* ── 草稿连线 ─────────────────────────────────────── */
  let draftEl = null;
  function setDraft(fromRect, wx, wy, side) {
    if (!draftEl) {
      draftEl = document.createElementNS(NS, "path");
      draftEl.setAttribute("class", "edge draft");
      els.edgeG.appendChild(draftEl);
    }
    const cx = fromRect.x + fromRect.w / 2;
    const cy = fromRect.y + fromRect.h / 2;
    let p1;
    /* 从哪个端口按下去，预览线就从那条边出发，不跟着光标乱跳 */
    if (side) {
      p1 = sideAnchor(fromRect, side);
    } else if (Math.abs(wx - cx) >= Math.abs(wy - cy)) {
      p1 = wx >= cx
        ? { x: fromRect.x + fromRect.w, y: cy, nx: 1, ny: 0 }
        : { x: fromRect.x, y: cy, nx: -1, ny: 0 };
    } else {
      p1 = wy >= cy
        ? { x: cx, y: fromRect.y + fromRect.h, nx: 0, ny: 1 }
        : { x: cx, y: fromRect.y, nx: 0, ny: -1 };
    }
    draftEl.setAttribute("d", curvePath(p1, { x: wx, y: wy, nx: 0, ny: 0 }));
  }

  function clearDraft() {
    if (draftEl) {
      draftEl.remove();
      draftEl = null;
    }
  }

  /* ── 选中态 ───────────────────────────────────────── */
  function markSelection() {
    const sel = new Set(S.state.selection);
    els.layerCards.querySelectorAll(".card").forEach((el) => {
      el.classList.toggle("selected", sel.has(el.dataset.id));
    });
    els.layerGroups.querySelectorAll(".group").forEach((el) => {
      el.classList.toggle("selected", sel.has(el.dataset.id));
    });
    els.edgeG.querySelectorAll(".edge").forEach((el) => {
      el.classList.toggle("focused", sel.has(el.dataset.edge));
    });
  }

  /* ── 总渲染 ───────────────────────────────────────── */
  function render() {
    renderGroups();
    renderCards();
    renderEdges();
    applyView();
  }

  function updateEdges() {
    renderEdges();
  }

  /* ── 视图操作 ─────────────────────────────────────── */
  function zoomAt(clientX, clientY, factor) {
    const r = els.viewport.getBoundingClientRect();
    const mx = clientX - r.left;
    const my = clientY - r.top;
    const wx = (mx - View.x) / View.scale;
    const wy = (my - View.y) / View.scale;
    const next = Math.min(5, Math.max(0.1, View.scale * factor));
    if (next === View.scale) return;
    View.scale = next;
    View.x = mx - wx * View.scale;
    View.y = my - wy * View.scale;
    applyView();
  }

  function fitRect(rect, maxScale) {
    if (!rect) return;
    const { w, h } = viewportSize();
    const pad = 80;
    const sx = (w - pad * 2) / Math.max(rect.w, 1);
    const sy = (h - pad * 2) / Math.max(rect.h, 1);
    let s = Math.min(sx, sy);
    s = Math.min(s, maxScale || 1);
    s = Math.max(0.1, Math.min(5, s));
    View.scale = s;
    View.x = (w - rect.w * s) / 2 - rect.x * s;
    View.y = (h - rect.h * s) / 2 - rect.y * s;
    applyView();
  }

  function fitAll() {
    const b = S.board();
    if (!b || !b.cards.length) return;
    fitRect(unionRect(b.cards.map(cardRect)), 1);
  }

  function worldRectToScreenRect(r) {
    return {
      x: r.x * View.scale + View.x,
      y: r.y * View.scale + View.y,
      w: r.w * View.scale,
      h: r.h * View.scale,
    };
  }

  /* 灵感逻辑板：左侧点线面体导轨，右侧留白给视频卡和备注 */
  function logicboardEl(card) {
    const el = document.createElement("div");
    el.className = "card card-sheet sheet-logicboard";
    el.dataset.id = card.id;
    el.style.left = card.x + "px";
    el.style.top = card.y + "px";
    el.style.width = (card.w || 1620) + "px";
    el.style.height = S.cardHeight(card) + "px";
    const RAILS = [
      ["点", "可复用细节"],
      ["线", "一条能跑的机制或流程"],
      ["面", "一套系统或一种风格"],
      ["体", "一个完整作品"],
    ];
    let railHtml = "";
    RAILS.forEach((r, i) => {
      railHtml +=
        '<div class="lb-node" data-lbnode="' +
        r[0] +
        '"><div class="lb-node-t">' +
        r[0] +
        '</div><div class="lb-node-d">' +
        r[1] +
        "</div></div>";
      if (i < RAILS.length - 1) railHtml += '<div class="lb-arrow"></div>';
    });
    el.innerHTML =
      '<div class="lb-title" contenteditable="false" data-lbtitle="1">' +
      esc(card.title || "点线面体 · 灵感逻辑板") +
      "</div>" +
      '<div class="lb-project"><span class="lb-project-label">项目名称：</span>' +
      '<span class="lb-project-val" contenteditable="false" data-lbproject="1">' +
      esc(card.project || "") +
      "</span></div>" +
      '<div class="lb-main"><div class="lb-rail">' +
      railHtml +
      '</div><div class="lb-work" data-lbwork="1"></div></div>' +
      PORTS +
      RZ;
    return el;
  }

  /* ── 渲染：系统设计板 ──────────────────────────────── */
  function dbField(f, key, ph) {
    return (
      '<div class="db-body" contenteditable="false" spellcheck="false" data-dfield="' +
      key +
      '" data-ph="' +
      ph +
      '">' +
      esc((f && f[key]) || "") +
      "</div>"
    );
  }

  function designboardEl(card) {
    const el = document.createElement("div");
    el.className = "card card-sheet sheet-designboard";
    el.dataset.id = card.id;
    el.style.left = card.x + "px";
    el.style.top = card.y + "px";
    el.style.width = (card.w || 1040) + "px";
    el.style.height = S.cardHeight(card) + "px";
    const f = card.fields || {};
    const cap = f.cap || {};
    const capRow = (label, key, oldKey) =>
      '<div class="db-caprow"><span class="db-cl">' +
      label +
      '</span><span class="db-cv" contenteditable="false" spellcheck="false" data-dfield="cap.' +
      key +
      '" data-ph="—">' +
      esc(cap[key] !== undefined ? cap[key] : cap[oldKey] || "") +
      "</span></div>";
    el.innerHTML =
      '<div class="lb-title" contenteditable="false" spellcheck="false" data-lbtitle="1">' +
      esc(card.title || "系统设计板") +
      "</div>" +
      '<div class="lb-project"><span class="lb-project-label">项目名称：</span>' +
      '<span class="lb-project-val" contenteditable="false" spellcheck="false" data-lbproject="1">' +
      esc(card.project || "") +
      "</span></div>" +
      '<div class="db-grid">' +
      '<div class="db-box db-q"><div class="db-h">待确认的问题</div>' +
      dbField(f, "questions", "还有哪些没想清楚？") +
      "</div>" +
      '<div class="db-box db-n"><div class="db-h">粗略笔记</div>' +
      dbField(f, "notes", "想到什么先记下来") +
      "</div>" +
      '<div class="db-box db-t"><div class="db-h">我的思考</div>' +
      dbField(f, "thoughts", "这条路为什么成立") +
      "</div>" +
      '<div class="db-box db-f"><div class="db-h">功能点</div>' +
      dbField(f, "features", "1.") +
      "</div>" +
      '<div class="db-box db-c"><div class="db-h">投入估算</div><div class="db-cap">' +
      capRow("现在", "now", "now") +
      capRow("人力", "people", "storage") +
      capRow("周期", "cycle", "mau") +
      capRow("素材量", "assets", "qps") +
      capRow("做完后", "after", "five") +
      "</div></div>" +
      '<div class="db-box db-a"><div class="db-h">落地方式</div>' +
      dbField(f, "api", "入口 → 触发 → 呈现") +
      "</div>" +
      '<div class="db-box db-d"><div class="db-h">关键设定</div>' +
      dbField(f, "data", "定死的规则 / 数值") +
      "</div>" +
      "</div>" +
      '<div class="sheet-foot">' +
      sheetFoot(card) +
      "</div>" +
      PORTS +
      RZ;
    return el;
  }

  /* ── 板内自由画布：块的坐标、默认摆位、箭头跟随 ─────── */
  const BW = 360; /* 块宽 */
  const BH = 74; /* 块基准高 */
  const VG = 50; /* 块间距上限 */
  const CW = 156; /* 输入胶囊宽 */
  const CG = 16; /* 胶囊间距 */
  const LEFTPAD = 12;
  const RIGHTPAD = 64;

  function measure(node) {
    return {
      x: node.offsetLeft,
      y: node.offsetTop,
      w: node.offsetWidth,
      h: node.offsetHeight,
    };
  }

  /* 板内拖动的边界：块必须整个留在内容区里 */
  function sheetBounds(node, host) {
    const padL = node.dataset.padl ? parseFloat(node.dataset.padl) : LEFTPAD;
    const padR = node.dataset.padr ? parseFloat(node.dataset.padr) : RIGHTPAD;
    const padT = node.dataset.padt ? parseFloat(node.dataset.padt) : 10;
    const padB = node.dataset.padb ? parseFloat(node.dataset.padb) : 10;
    const w = node.offsetWidth || BW;
    const h = node.offsetHeight || BH;
    const W = host.clientWidth;
    const H = host.clientHeight;
    return {
      minX: padL,
      maxX: Math.max(padL, W - w - padR),
      minY: padT,
      maxY: Math.max(padT, H - h - padB),
    };
  }

  function setPos(node, x, y, host) {
    if (!node) return;
    const b = sheetBounds(node, host);
    node.style.left = Math.round(Math.min(b.maxX, Math.max(b.minX, x))) + "px";
    node.style.top = Math.round(Math.min(b.maxY, Math.max(b.minY, y))) + "px";
  }

  /* 一列要塞进 slots 个块再加一行输入：算出行间距 */
  function clampGap(slots, H, extra) {
    const avail = Math.max(180, H - 32 - (extra || 0));
    const need = (slots + 1) * BH;
    return Math.max(14, Math.min(VG, Math.round((avail - need) / Math.max(1, slots))));
  }

  /* 两块之间画一条竖向曲线箭头；b 在上就往上连 */
  function wireD(a, b) {
    const acx = Math.round(a.x + a.w / 2);
    const bcx = Math.round(b.x + b.w / 2);
    const up = b.y + b.h / 2 < a.y + a.h / 2;
    const y1 = up ? a.y : a.y + a.h;
    const y2 = up ? b.y + b.h : b.y;
    const k = Math.max(16, Math.abs(y2 - y1) / 2);
    const dir = up ? -1 : 1;
    return (
      "M " + acx + " " + y1 + " C " + acx + " " + (y1 + k * dir) +
      ", " + bcx + " " + (y2 - k * dir) + ", " + bcx + " " + y2
    );
  }

  /* 每条线画两层：一层透明加粗的命中区，一层看得见的线 */
  function wireSvg(host, card, paths) {
    const svg = host.querySelector("[data-wires]");
    if (!svg) return;
    const mk = "wm" + card.id;
    const mk2 = "wd" + card.id;
    let html =
      '<defs><marker id="' + mk + '" markerWidth="9" markerHeight="9" refX="7.5" refY="4.5" orient="auto">' +
      '<path d="M0,0 L9,4.5 L0,9 Z" fill="#1F3A4D"/></marker>' +
      '<marker id="' + mk2 + '" markerWidth="9" markerHeight="9" refX="7.5" refY="4.5" orient="auto">' +
      '<path d="M0,0 L9,4.5 L0,9 Z" fill="#C08A2E"/></marker></defs>';
    paths.forEach((p) => {
      if (!p || !p.d) return;
      const key = esc(p.key || "");
      html +=
        '<path class="sheet-wire-hit" data-wire="' + key + '" d="' + p.d +
        '" fill="none" stroke="transparent" stroke-width="18"/>' +
        '<path class="sheet-wire' + (p.manual ? " manual" : "") + '" data-wire="' + key + '" d="' + p.d +
        '" fill="none" stroke="' + (p.color || "#1F3A4D") +
        '" stroke-width="' + (p.w || 2) + '"' +
        (p.dash ? ' stroke-dasharray="7 7"' : "") +
        (p.arrow ? ' marker-end="url(#' + (p.dash ? mk2 : mk) + ')"' : "") + "/>";
    });
    svg.innerHTML = html;
  }

  /* 块的四边连线点：从这儿能拉出一条新线 */
  function portDots() {
    return (
      '<span class="sp sp-t" data-sport="t"></span>' +
      '<span class="sp sp-r" data-sport="r"></span>' +
      '<span class="sp sp-b" data-sport="b"></span>' +
      '<span class="sp sp-l" data-sport="l"></span>'
    );
  }

  /* 连线端点：块用 data-blk 定位，汇合点是虚拟端点 */
  function sheetRect(host, key) {
    if (key === "@j") {
      const j = host.querySelector(".dg-junction");
      return j ? measure(j) : null;
    }
    const el = host.querySelector('[data-blk="' + key + '"]');
    return el ? measure(el) : null;
  }

  /* 一张板上的全部连线：默认自动连 + 用户自己拉的，减掉被删的 */
  function sheetWireList(card) {
    const list = [];
    const cut = card.cut || [];
    const add = (from, to, style) => {
      const key = from + ">" + to;
      if (cut.indexOf(key) >= 0) return;
      list.push({
        key: key,
        from: from,
        to: to,
        color: (style && style.color) || "#1F3A4D",
        dash: !!(style && style.dash),
        w: 2,
        arrow: true,
      });
    };
    if (card.type === "pipeline") {
      const stages = card.stages || [];
      (card.inputs || []).forEach((it) => {
        if (stages[0]) add("in:" + it.id, "stage:" + stages[0].id);
      });
      for (let i = 0; i < stages.length - 1; i++) {
        add("stage:" + stages[i].id, "stage:" + stages[i + 1].id);
      }
      if (stages.length) add("stage:" + stages[stages.length - 1].id, "out");
      if (card.track) add("track", "out", { color: "#C08A2E", dash: true });
    } else {
      const nodes = card.nodes || [];
      (card.inputs || []).forEach((it) => {
        if (nodes[0]) add("in:" + it.id, "node:" + nodes[0].id);
      });
      for (let i = 0; i < nodes.length - 1; i++) {
        add("node:" + nodes[i].id, "node:" + nodes[i + 1].id);
      }
      if (nodes.length) add("node:" + nodes[nodes.length - 1].id, "@j");
      add("@j", "out");
      const firstIn = (card.inputs || [])[0];
      if (firstIn) add("in:" + firstIn.id, "@j", { color: "#C08A2E", dash: true });
    }
    /* 用户自己拉的线：跟默认线同一个皮肤，只是能单独删 */
    (card.wires || []).forEach((w) => {
      list.push({
        key: w.id,
        from: w.from,
        to: w.to,
        fromSide: w.fromSide || "",
        toSide: w.toSide || "",
        color: "#1F3A4D",
        w: 2,
        arrow: true,
        manual: true,
      });
    });
    return list;
  }

  function drawSheetWires(host, card) {
    const paths = [];
    const seen = new Map();
    sheetWireList(card).forEach((w) => {
      const a = sheetRect(host, w.from);
      const b = sheetRect(host, w.to);
      if (!a || !b) return;
      /* 自己拉的线：从哪个端口出、落在哪个端口，就走那两条边，
         所以能左边连右边；默认线仍是流水线的上下串联 */
      if (w.manual && (w.fromSide || w.toSide)) {
        const upward = b.y + b.h / 2 < a.y + a.h / 2;
        const aS = w.fromSide || (upward ? "t" : "b");
        const bS = w.toSide || (upward ? "b" : "t");
        paths.push(
          Object.assign({}, w, { d: curvePath(sideAnchor(a, aS), sideAnchor(b, bS)) })
        );
        return;
      }
      /* 同一对块连了多条：后面的左右错开，能看出是几条 */
      const pair = w.from + "|" + w.to;
      const nth = seen.get(pair) || 0;
      seen.set(pair, nth + 1);
      const off = nth ? (nth % 2 ? 1 : -1) * Math.ceil(nth / 2) * 10 : 0;
      paths.push(
        Object.assign({}, w, {
          d: wireD({ x: a.x + off, y: a.y, w: a.w, h: a.h }, { x: b.x + off, y: b.y, w: b.w, h: b.h }),
        })
      );
    });
    wireSvg(host, card, paths);
  }

  /* 拖拽中的那条预览线：直接改 d，别整层重画 */
  function draftWire(host, x1, y1, x2, y2) {
    const svg = host.querySelector("[data-wires]");
    if (!svg) return;
    let p = svg.querySelector(".sheet-wire-draft");
    if (!p) {
      p = document.createElementNS("http://www.w3.org/2000/svg", "path");
      p.setAttribute("class", "sheet-wire-draft");
      p.setAttribute("fill", "none");
      p.setAttribute("stroke", "#1F3A4D");
      p.setAttribute("stroke-width", "2.5");
      p.setAttribute("stroke-dasharray", "6 6");
      svg.appendChild(p);
    }
    p.setAttribute("d", "M " + x1 + " " + y1 + " L " + x2 + " " + y2);
  }

  function clearDraftWire(host) {
    const svg = host && host.querySelector("[data-wires]");
    if (!svg) return;
    const p = svg.querySelector(".sheet-wire-draft");
    if (p) p.remove();
  }

  /* 记过坐标就用记的，没记过就按默认竖列重排 */
  function layoutSheet(el, card) {
    const host =
      el.querySelector(".pp-body") || el.querySelector(".dg-body") || el.querySelector(".rt-body");
    if (!host || !host.clientWidth) return;
    if (card.type === "pipeline") layoutPipeline(host, card);
    else if (card.type === "ratio") layoutRatio(host, card);
    else layoutDiagram(host, card);
  }

  function layoutPipeline(host, card) {
    const stages = card.stages || [];
    const inputs = card.inputs || [];
    const n = stages.length;
    const W = host.clientWidth;
    const H = host.clientHeight;
    const vg = clampGap(n + 1, H, 0);
    const outEl = host.querySelector(".pp-out");

    outEl.dataset.padl = LEFTPAD;
    outEl.dataset.padr = RIGHTPAD;
    setPos(
      outEl,
      card.outSx == null ? (W - BW) / 2 : card.outSx,
      card.outSy == null ? 14 : card.outSy,
      host
    );

    stages.forEach((s, i) => {
      const u = host.querySelector('[data-blk="stage:' + s.id + '"]');
      if (!u) return;
      u.dataset.padl = s.note ? 252 : LEFTPAD; /* 左边要给注记留地方 */
      u.dataset.padr = 112; /* 右边要给「可选」和 × 留地方 */
      const row = n - i; /* 最上面那道排第一行 */
      setPos(
        u,
        s.sx == null ? (W - BW) / 2 : s.sx,
        s.sy == null ? 14 + row * (BH + vg) : s.sy,
        host
      );
    });

    const inputY = 14 + (n + 1) * (BH + vg);
    const m = inputs.length;
    const total = m * CW + Math.max(0, m - 1) * CG;
    inputs.forEach((it, j) => {
      const c = host.querySelector('[data-blk="in:' + it.id + '"]');
      if (!c) return;
      c.dataset.padl = LEFTPAD;
      c.dataset.padr = LEFTPAD;
      setPos(
        c,
        it.sx == null ? (W - total) / 2 + j * (CW + CG) : it.sx,
        it.sy == null ? inputY : it.sy,
        host
      );
    });

    const trackEl = host.querySelector(".pp-track");
    if (trackEl) {
      trackEl.dataset.padl = LEFTPAD;
      trackEl.dataset.padr = LEFTPAD;
      setPos(
        trackEl,
        card.trackSx == null ? W - 292 : card.trackSx,
        card.trackSy == null ? Math.min(H - 52, inputY + BH + 6) : card.trackSy,
        host
      );
    }

    drawSheetWires(host, card);
  }

  /* ── 渲染：管线拆解板（板内自由摆放） ─────────────────── */
  function pipelineEl(card) {
    const el = document.createElement("div");
    el.className = "card card-sheet sheet-pipeline";
    el.dataset.id = card.id;
    el.style.left = card.x + "px";
    el.style.top = card.y + "px";
    el.style.width = (card.w || 980) + "px";
    el.style.height = S.cardHeight(card) + "px";

    let blocksHtml = "";
    (card.stages || []).forEach((s) => {
      blocksHtml +=
        '<div class="pp-unit" data-blk="stage:' + s.id + '">' +
        '<div class="pp-box' + (s.optional ? " opt" : "") +
        '" contenteditable="false" spellcheck="false" data-ppstage="' + s.id + '">' +
        esc(s.name || "阶段") + "</div>" +
        '<div class="pp-note" contenteditable="false" spellcheck="false" data-ppnote="' + s.id + '">' +
        esc(s.note || "") + "</div>" +
        '<span class="pp-side"><span class="pp-optbtn' + (s.optional ? " on" : "") +
        '" data-ppopt="' + s.id + '">可选</span></span>' +
        portDots() +
        "</div>";
    });

    (card.inputs || []).forEach((it) => {
      blocksHtml +=
        '<div class="pp-chip" data-blk="in:' + it.id +
        '" contenteditable="false" spellcheck="false" data-ppin="' + it.id + '">' +
        esc(it.name || "输入") + portDots() + "</div>";
    });

    el.innerHTML =
      '<div class="lb-title" contenteditable="false" spellcheck="false" data-lbtitle="1">' +
      esc(card.title || "管线拆解板") +
      "</div>" +
      '<div class="lb-project"><span class="lb-project-label">项目名称：</span>' +
      '<span class="lb-project-val" contenteditable="false" spellcheck="false" data-lbproject="1">' +
      esc(card.project || "") +
      "</span></div>" +
      '<div class="pp-body">' +
      '<svg class="sheet-wires" data-wires="1"></svg>' +
      '<div class="pp-out" data-blk="out" contenteditable="false" spellcheck="false" data-ppout="1">' +
      esc(card.output || "成片（输出）") + portDots() + "</div>" +
      blocksHtml +
      '<div class="pp-track" data-blk="track" contenteditable="false" spellcheck="false" data-pptrack="1">' +
      esc(card.track || "") + "</div>" +
      "</div>" +
      '<div class="sheet-foot">' +
      sheetFoot(card) +
      "</div>" +
      PORTS +
      RZ;
    return el;
  }

  /* 只重画箭头（拖动时用，不动块自己记住的坐标） */
  function sheetWires(el, card) {
    if (!el) return;
    const host =
      el.querySelector(".pp-body") || el.querySelector(".dg-body") || el.querySelector(".rt-body");
    if (!host) return;
    drawSheetWires(host, card);
  }

  /* ── 结构框图卡：容器随节点外接框重画，旁路绕到汇合点 ─── */
  function layoutDiagram(host, card) {
    const nodes = card.nodes || [];
    const inputs = card.inputs || [];
    const n = nodes.length;
    const W = host.clientWidth;
    const H = host.clientHeight;
    const boxEl = host.querySelector(".dg-container");
    const outEl = host.querySelector(".dg-out");
    const jEl = host.querySelector(".dg-junction");

    outEl.dataset.padl = LEFTPAD;
    outEl.dataset.padr = RIGHTPAD;
    setPos(
      outEl,
      card.outSx == null ? (W - BW) / 2 : card.outSx,
      card.outSy == null ? 14 : card.outSy,
      host
    );

    /* 汇合点挂在输出框正下方，是本级结果与原输入合并的地方 */
    const oR = measure(outEl);
    const jw = jEl.offsetWidth || 34;
    const jy = oR.y + oR.h + 20;
    jEl.style.left = Math.round(oR.x + oR.w / 2 - jw / 2) + "px";
    jEl.style.top = Math.round(jy) + "px";

    const vg = clampGap(n + 2, H, 34 + 64);
    const top = jy + jw + 26; /* 容器上沿要给汇合点留位置 */
    nodes.forEach((nd, i) => {
      const u = host.querySelector('[data-blk="node:' + nd.id + '"]');
      if (!u) return;
      u.dataset.padl = LEFTPAD;
      u.dataset.padr = 56;
      setPos(
        u,
        nd.sx == null ? (W - BW) / 2 : nd.sx,
        nd.sy == null ? top + (n - 1 - i) * (BH + vg) : nd.sy,
        host
      );
    });

    const inputY = top + n * (BH + vg);
    const m = inputs.length;
    const total = m * CW + Math.max(0, m - 1) * CG;
    inputs.forEach((it, j) => {
      const c = host.querySelector('[data-blk="in:' + it.id + '"]');
      if (!c) return;
      c.dataset.padl = LEFTPAD;
      c.dataset.padr = LEFTPAD;
      setPos(
        c,
        it.sx == null ? (W - total) / 2 + j * (CW + CG) : it.sx,
        it.sy == null ? inputY : it.sy,
        host
      );
    });

    /* 容器：默认铺满主体、四周留一圈底色（跟系统设计板的分区框一样），
    /* 容器：固定一块白底背景板，四边留一样宽（12px）的底色，
       底边收在图例上方。不跟着节点走，左右才不会一边贴边一边留空 */
    const ins = 12;
    const legendEl = host.querySelector(".dg-legend");
    const bottom = legendEl ? Math.min(H - ins, legendEl.offsetTop - 14) : H - ins;
    boxEl.style.left = ins + "px";
    boxEl.style.top = ins + "px";
    boxEl.style.width = Math.max(0, W - ins * 2) + "px";
    boxEl.style.height = Math.max(0, bottom - ins) + "px";

    drawSheetWires(host, card);
  }

  /* ── 渲染：结构框图卡（嵌套容器 + ×N + 旁路） ───────── */
  function diagramEl(card) {
    const el = document.createElement("div");
    el.className = "card card-sheet sheet-diagram";
    el.dataset.id = card.id;
    el.style.left = card.x + "px";
    el.style.top = card.y + "px";
    el.style.width = (card.w || 920) + "px";
    el.style.height = S.cardHeight(card) + "px";

    let blocksHtml = "";
    (card.nodes || []).forEach((nd) => {
      blocksHtml +=
        '<div class="dg-unit" data-blk="node:' + nd.id + '">' +
        '<div class="dg-node ' + (nd.kind === "tan" ? "tan" : "blue") +
        '" contenteditable="false" spellcheck="false" data-dgnode="' + nd.id + '">' +
        esc(nd.name || "节点") + "</div>" +
        portDots() +
        "</div>";
    });
    (card.inputs || []).forEach((it) => {
      blocksHtml +=
        '<div class="pp-chip" data-blk="in:' + it.id +
        '" contenteditable="false" spellcheck="false" data-dgin="' + it.id + '">' +
        esc(it.name || "输入") + portDots() + "</div>";
    });

    el.innerHTML =
      '<div class="lb-title" contenteditable="false" spellcheck="false" data-lbtitle="1">' +
      esc(card.title || "结构框图卡") +
      "</div>" +
      '<div class="lb-project"><span class="lb-project-label">项目名称：</span>' +
      '<span class="lb-project-val" contenteditable="false" spellcheck="false" data-lbproject="1">' +
      esc(card.project || "") +
      "</span></div>" +
      '<div class="dg-body">' +
      '<svg class="sheet-wires" data-wires="1"></svg>' +
      '<div class="dg-container"></div>' +
      '<div class="dg-out" data-blk="out" contenteditable="false" spellcheck="false" data-dgout="1">' +
      esc(card.output || "输出") + portDots() + "</div>" +
      '<div class="dg-junction"><span class="dg-plus">＋</span></div>' +
      blocksHtml +
      '<div class="dg-legend" contenteditable="false" spellcheck="false" data-dglegend="1">' +
      esc(card.legend || "") + "</div>" +
      "</div>" +
      '<div class="sheet-foot">' +
      sheetFoot(card) +
      "</div>" +
      PORTS +
      RZ;
    return el;
  }

  /* ── 渲染：面积占比图（面积 = 占比，块可拖可缩） ─────── */
  /* 百分比 / 秒数都要能读出口：整数不带小数点，非整数留一位 */
  function numText(v) {
    const n = Math.round((Number(v) || 0) * 10) / 10;
    return String(n);
  }

  function ratioSum(segs) {
    return (segs || []).reduce((s, x) => s + Math.max(0, Number(x.pct) || 0), 0);
  }

  /* 块的四角四边手柄：拖它改大小 */
  function rzHandles(attr) {
    return ["n", "s", "e", "w", "ne", "nw", "se", "sw"]
      .map((d) => '<span class="rt-rz rrz-' + d + '" data-' + attr + '="' + d + '"></span>')
      .join("");
  }

  /* 按占比把块铺成一张图：最大的那块占左边一整条，其余分成两行铺在右边 */
  function ratioLayout(segs, W, H) {
    const G = 12;
    const list = (segs || []).map((sg) => ({ sg: sg, v: Math.max(0.5, Number(sg.pct) || 0.5) }));
    if (!list.length) return [];
    const total = list.reduce((s, it) => s + it.v, 0);
    const out = [];
    const push = (sg, x, y, w, h) =>
      out.push({
        sg: sg,
        x: Math.round(x),
        y: Math.round(y),
        w: Math.max(56, Math.round(w)),
        h: Math.max(48, Math.round(h)),
      });

    const rowsOf = (items, x, y, w, h) => {
      if (!items.length) return;
      const rows = items.length <= 2 ? 1 : 2;
      const per = Math.ceil(items.length / rows);
      const groups = [];
      for (let i = 0; i < items.length; i += per) groups.push(items.slice(i, i + per));
      const sumOf = (arr) => arr.reduce((s, it) => s + it.v, 0);
      const all = sumOf(items);
      const availH = h - G * (groups.length - 1);
      let yy = y;
      groups.forEach((g, gi) => {
        const gh = gi === groups.length - 1 ? y + h - yy : (sumOf(g) / all) * availH;
        const availW = w - G * (g.length - 1);
        const gsum = sumOf(g);
        let xx = x;
        g.forEach((it, i) => {
          const bw = i === g.length - 1 ? x + w - xx : (it.v / gsum) * availW;
          push(it.sg, xx, yy, bw, gh);
          xx += bw + G;
        });
        yy += gh + G;
      });
    };

    /* 头一块占比过 1/3 就让它独占左侧一条，跟参考图一致 */
    const bigIdx = list.length >= 3 && list[0].v / total >= 0.34 ? 0 : -1;
    if (bigIdx === 0) {
      const bw = (list[0].v / total) * (W - G);
      push(list[0].sg, 0, 0, bw, H);
      rowsOf(list.slice(1), bw + G, 0, W - bw - G, H);
    } else {
      rowsOf(list, 0, 0, W, H);
    }
    return out;
  }

  function ratioEl(card) {
    const el = document.createElement("div");
    el.className = "card card-sheet sheet-ratio";
    el.dataset.id = card.id;
    el.style.left = card.x + "px";
    el.style.top = card.y + "px";
    el.style.width = (card.w || 980) + "px";
    el.style.height = S.cardHeight(card) + "px";

    const segs = card.segs || [];
    const sum = ratioSum(segs);
    const dur = Math.max(0, Number(card.duration) || 0);
    let blocksHtml = "";

    segs.forEach((sg, i) => {
      const raw = Math.max(0, Number(sg.pct) || 0);
      const pct = sum ? Math.round((raw / sum) * 1000) / 10 : 0;
      const sec = sum && dur ? Math.round((dur * raw) / sum) : 0;
      const subs = sg.subs || [];
      let subHtml = "";
      subs.forEach((sb) => {
        subHtml +=
          '<div class="rt-sub" data-blk="sub:' + sg.id + ":" + sb.id +
          '" data-padl="0" data-padr="0" data-padt="0" data-padb="0">' +
          '<span class="rt-sublbl" contenteditable="false" spellcheck="false" data-rtname="' +
          sg.id + ":" + sb.id + '">' + esc(sb.name || "要点") + "</span>" +
          '<span class="rt-subsec" contenteditable="false" spellcheck="false" data-rtsec="' +
          sg.id + ":" + sb.id + '">' + numText(sb.sec) + "s</span>" +
          rzHandles("rtsubrz") +
          "</div>";
      });
      blocksHtml +=
        '<div class="rt-block' + (subs.length ? " has-subs" : " center") +
        ' tone-' + (i % 5) + '" data-blk="seg:' + sg.id +
        '" data-padl="0" data-padr="0" data-padt="0" data-padb="0">' +
        '<div class="rt-hd">' +
        '<span class="rt-name" contenteditable="false" spellcheck="false" data-rtname="' +
        sg.id + '">' + esc(sg.name || "分段") + "</span>" +
        '<span class="rt-meta" data-rtmeta="' + sg.id + '">' +
        numText(sec) + "s · " + numText(pct) + "%</span>" +
        "</div>" +
        '<div class="rt-subs">' + subHtml + "</div>" +
        rzHandles("rtrz") +
        "</div>";
    });

    el.innerHTML =
      '<div class="lb-title" contenteditable="false" spellcheck="false" data-lbtitle="1">' +
      esc(card.title || "面积占比图") +
      "</div>" +
      '<div class="lb-project"><span class="lb-project-label">项目名称：</span>' +
      '<span class="lb-project-val" contenteditable="false" spellcheck="false" data-lbproject="1">' +
      esc(card.project || "") +
      "</span></div>" +
      '<div class="rt-body">' +
      (blocksHtml || '<span class="rt-empty">右键添加分段</span>') +
      "</div>" +
      '<div class="sheet-foot">' +
      sheetFoot(card) +
      "</div>" +
      PORTS +
      RZ;
    return el;
  }

  /* ── 渲染：甘特图（团队 / 任务 / 时间条 + 今天红线） ─── */
  function ganttEl(card) {
    const el = document.createElement("div");
    el.className = "card card-sheet sheet-gantt";
    el.dataset.id = card.id;
    el.style.left = card.x + "px";
    el.style.top = card.y + "px";
    el.style.width = (card.w || 1080) + "px";
    el.style.height = S.cardHeight(card) + "px";

    const days = card.days && card.days.length ? card.days : ["D1", "D2", "D3"];
    const N = days.length;
    const today = Math.max(0, Math.min(N, Number(card.today) || 0));

    let perHtml = "";
    (card.periods || []).forEach((p) => {
      perHtml +=
        '<div class="gt-period" style="flex:' + (Number(p.span) || 1) +
        ' 1 0" contenteditable="false" spellcheck="false" data-gpperiod="' + p.id + '">' +
        esc(p.name || "周期") + "</div>";
    });

    let dayHtml = "";
    days.forEach((d, i) => {
      dayHtml +=
        '<div class="gt-day" contenteditable="false" spellcheck="false" data-gpday="' + i + '">' +
        esc(d) + "</div>";
    });

    let rowsHtml = "";
    (card.groups || []).forEach((g) => {
      rowsHtml +=
        '<div class="gt-band" data-blk="grp:' + g.id + '">' +
        '<span class="gt-gname" contenteditable="false" spellcheck="false" data-gpgroup="' +
        g.id + '">' + esc(g.name || "分组") + "</span></div>";
      (g.tasks || []).forEach((t) => {
        const rawStart = Number(t.start) || 0;
        const rawLen = Math.max(0.4, Number(t.len) || 1);
        const start = Math.max(0, Math.min(N, rawStart));
        const len = Math.max(0.4, Math.min(N - start, rawLen));
        const done = Math.max(0, Math.min(1, Number(t.done) || 0));
        rowsHtml +=
          '<div class="gt-row" data-blk="task:' + t.id + '">' +
          '<div class="gt-name" contenteditable="false" spellcheck="false" data-gptask="' +
          t.id + '">' + esc(t.name || "任务") + "</div>" +
          '<div class="gt-track">' +
          '<div class="gt-bar' + (t.milestone ? " ms" : "") + '" style="left:' +
          (start / N) * 100 + "%;width:" + (len / N) * 100 + '%">' +
          (done ? '<i class="gt-fill" style="width:' + Math.round(done * 100) + '%"></i>' : "") +
          (t.milestone
            ? '<span class="gt-ms"></span>'
            : '<i class="gt-grip gl"></i><i class="gt-grip gr"></i>') +
          "</div></div></div>";
      });
    });

    el.innerHTML =
      '<div class="lb-title" contenteditable="false" spellcheck="false" data-lbtitle="1">' +
      esc(card.title || "甘特图") +
      "</div>" +
      '<div class="lb-project"><span class="lb-project-label">项目名称：</span>' +
      '<span class="lb-project-val" contenteditable="false" spellcheck="false" data-lbproject="1">' +
      esc(card.project || "") +
      "</span></div>" +
      '<div class="gt-body" style="--gtn:' + N + '">' +
      '<div class="gt-head">' +
      '<div class="gt-hname">任务</div>' +
      '<div class="gt-hright">' +
      '<div class="gt-periods">' + perHtml + "</div>" +
      '<div class="gt-days">' + dayHtml + "</div>" +
      "</div></div>" +
      '<div class="gt-rows">' +
      rowsHtml +
      '<div class="gt-tline">' +
      '<div class="gt-today" data-gptoday="1" style="left:' + (today / N) * 100 + '%">' +
      '<span class="gt-today-hit"></span>' +
      '<span class="gt-today-lbl">今天</span>' +
      "</div></div></div>" +
      '<div class="gt-legend">深色填充 = 已完成比例 · 竖箭头 = 前置依赖 · 菱形 = 里程碑 · 红虚线 = 今天</div>' +
      "</div>" +
      '<div class="sheet-foot">' +
      sheetFoot(card) +
      "</div>" +
      PORTS +
      RZ;
    return el;
  }

  function layoutRatio(host, card) {
    /* 块与要点都按记录摆；没记录过就按占比 / 竖排算默认值 */
    if (!host || !host.clientWidth) return;
    const W = host.clientWidth;
    const H = host.clientHeight;
    const segs = card.segs || [];
    const rects = ratioLayout(segs, W, H);

    rects.forEach((r) => {
      const sg = r.sg;
      const u = host.querySelector('[data-blk="seg:' + sg.id + '"]');
      if (!u) return;
      u.style.left = (sg.sx == null ? r.x : sg.sx) + "px";
      u.style.top = (sg.sy == null ? r.y : sg.sy) + "px";
      u.style.width = (sg.sw == null ? r.w : sg.sw) + "px";
      u.style.height = (sg.sh == null ? r.h : sg.sh) + "px";

      /* 要点：按 .rt-subs 这块容器的实际大小竖着等分，坐标以容器为基准 */
      const subs = sg.subs || [];
      const box = u.querySelector(".rt-subs");
      if (!box) return;
      const cw = box.clientWidth;
      const ch = box.clientHeight;
      const gap = 10;
      const n = Math.max(1, subs.length);
      const sh = Math.max(34, (ch - (n - 1) * gap) / n);
      subs.forEach((sb, i) => {
        const sEl = u.querySelector('[data-blk="sub:' + sg.id + ":" + sb.id + '"]');
        if (!sEl) return;
        sEl.style.left = (sb.sx == null ? 0 : sb.sx) + "px";
        sEl.style.top = (sb.sy == null ? Math.round(i * (sh + gap)) : sb.sy) + "px";
        sEl.style.width = (sb.sw == null ? cw : sb.sw) + "px";
        sEl.style.height = (sb.sh == null ? Math.round(sh) : sb.sh) + "px";
      });
    });
    /* 排完第一遍才开过渡：否则刚挂上去的块会从 0,0 飞过来 */
    host.classList.add("anim");
  }

  /* ── 渲染：九格爆款拆解（五列七块 + 两条通栏） ───────── */
  /* 老数据没有 col/row：按顺序往空槽里塞 */
  function nineGrid(cells) {
    const used = {};
    const out = [];
    cells.forEach((cl) => {
      const col = Number(cl.col);
      const row = Number(cl.row);
      const span = Number(cl.span) || 1;
      if (cl.col != null && !used[col + "|" + row]) {
        for (let k = 0; k < span; k++) used[col + "|" + (row + k)] = 1;
        out.push({ cell: cl, col: col, row: row, span: span });
        return;
      }
      if (cl.col != null) {
        out.push({ cell: cl, col: col, row: row, span: span });
        return;
      }
      /* 没坐标就找第一个空槽 */
      let placed = false;
      for (let r = 0; r < 2 && !placed; r++) {
        for (let c = 0; c < 5 && !placed; c++) {
          if (used[c + "|" + r]) continue;
          used[c + "|" + r] = 1;
          out.push({ cell: cl, col: c, row: r, span: 1 });
          placed = true;
        }
      }
      if (!placed) out.push({ cell: cl, col: 0, row: 0, span: 1 });
    });
    return out;
  }

  function nineEl(card) {
    const el = document.createElement("div");
    el.className = "card card-sheet sheet-nine";
    el.dataset.id = card.id;
    el.style.left = card.x + "px";
    el.style.top = card.y + "px";
    el.style.width = (card.w || 1060) + "px";
    el.style.height = S.cardHeight(card) + "px";

    let gridHtml = "";
    nineGrid(card.cells || []).forEach((it) => {
      const cl = it.cell;
      gridHtml +=
        '<div class="nv-cell" data-blk="cell:' + cl.id + '" style="grid-column:' +
        (it.col + 1) + ";grid-row:" + (it.row + 1) + " / span " + it.span + '">' +
        '<div class="nv-ch" contenteditable="false" spellcheck="false" data-nvtitle="' +
        cl.id + '" data-ph="标题">' + esc(cl.title || "") + "</div>" +
        '<div class="nv-ct" contenteditable="false" spellcheck="false" data-nvtext="' +
        cl.id + '" data-ph="写这一格">' + esc(cl.text || "") + "</div>" +
        "</div>";
    });

    el.innerHTML =
      '<div class="lb-title" contenteditable="false" spellcheck="false" data-lbtitle="1">' +
      esc(card.title || "九格爆款拆解") +
      "</div>" +
      '<div class="lb-project"><span class="lb-project-label">项目名称：</span>' +
      '<span class="lb-project-val" contenteditable="false" spellcheck="false" data-lbproject="1">' +
      esc(card.project || "") +
      "</span></div>" +
      '<div class="nv-body">' +
      '<div class="nv-grid">' + (gridHtml || '<span class="nv-empty">右键添加一段</span>') + "</div>" +
      '<div class="nv-tail">' +
      '<div class="nv-trow"><span class="nv-tl">结尾引导</span>' +
      '<span class="nv-tv" contenteditable="false" spellcheck="false" data-nvtail="cta" data-ph="结尾让观众做什么">' +
      esc(card.cta || "") + "</span></div>" +
      '<div class="nv-trow"><span class="nv-tl">可复用点</span>' +
      '<span class="nv-tv" contenteditable="false" spellcheck="false" data-nvtail="reuse" data-ph="这条能复用到哪">' +
      esc(card.reuse || "") + "</span></div>" +
      "</div>" +
      "</div>" +
      '<div class="sheet-foot">' +
      sheetFoot(card) +
      "</div>" +
      PORTS +
      RZ;
    return el;
  }

  /* ── 渲染：整理卡（行动清单 / 经验卡） ─────────────── */
  const SHEET_BADGE = { checklist: "行动清单", lesson: "他人案例分析板" };

  /* 把“3天 / 2周 / 1.5小时”统一折算成天数，用来看总工期 */
  function estDays(v) {
    const m = /(\d+(?:\.\d+)?)\s*(分钟|分|小时|时|天|日|周|星期|个月|月)?/.exec(
      String(v || "")
    );
    if (!m) return 0;
    const n = parseFloat(m[1]) || 0;
    const unit = m[2] || "天";
    if (unit === "分钟" || unit === "分") return n / 1440;
    if (unit === "小时" || unit === "时") return n / 24;
    if (unit === "周" || unit === "星期") return n * 7;
    if (unit === "个月" || unit === "月") return n * 30;
    return n;
  }

  function sheetFoot(card) {
    if (card.type === "checklist") {
      const gs = S.sheetGroups(card);
      let total = 0;
      let done = 0;
      let days = 0;
      gs.forEach((g) =>
        (g.items || []).forEach((i) => {
          total += 1;
          if (i.done) done += 1;
          days += estDays(i.est);
        })
      );
      const bits = [done + " / " + total + " 完成"];
      if (Math.round(days)) bits.push("预计约 " + Math.round(days) + " 天");
      return bits.join(" · ");
    }
    if (card.type === "designboard") {
      const f = card.fields || {};
      const cap = f.cap || {};
      let filled = 0;
      ["questions", "notes", "thoughts", "features", "api", "data"].forEach((k) => {
        if (String(f[k] || "").trim()) filled += 1;
      });
      Object.keys(cap).forEach((k) => {
        if (String(cap[k] || "").trim()) filled += 1;
      });
      return "7 个分区 · 已填 " + filled + " 格";
    }
    if (card.type === "pipeline") {
      const st = card.stages || [];
      const opt = st.filter((s) => s.optional).length;
      return (
        st.length +
        " 道工序 · " +
        (st.length - opt) +
        " 正式 · " +
        opt +
        " 可选 · " +
        (card.inputs || []).length +
        " 个输入"
      );
    }
    if (card.type === "diagram") {
      return (
        (card.nodes || []).length +
        " 个节点 · " +
        (card.inputs || []).length +
        " 个输入 · 1 条旁路"
      );
    }
    if (card.type === "ratio") {
      const segs = card.segs || [];
      const sum = ratioSum(segs);
      const dur = Math.max(0, Number(card.duration) || 0);
      let top = null;
      segs.forEach((sg) => {
        if (!top || (Number(sg.pct) || 0) > (Number(top.pct) || 0)) top = sg;
      });
      const bits = ["总时长 " + numText(dur) + " 秒", segs.length + " 段"];
      if (top && sum) {
        bits.push("最大一块 " + (top.name || "未命名") + " " +
          numText(Math.round(((Number(top.pct) || 0) / sum) * 1000) / 10) + "%");
      }
      return bits.join(" · ");
    }
    if (card.type === "nine") {
      const n = (card.cells || []).length;
      return "5 列 " + n + " 块 · 结尾引导 · 可复用点";
    }
    if (card.type === "gantt") {
      const days = card.days || [];
      const N = days.length || 1;
      const gs = card.groups || [];
      let tasks = 0;
      gs.forEach((g) => (tasks += (g.tasks || []).length));
      const t = Math.max(0, Math.min(N, Number(card.today) || 0));
      /* 今天落在第几天里：0 = D1 之前，3 = 到 D3 / D4 之间 */
      const idx = Math.min(N - 1, Math.max(0, Math.floor(t)));
      const lbl = days[idx] || "D" + (idx + 1);
      return gs.length + " 组 · " + tasks + " 项 · 今天 " + lbl;
    }
    return "做法 " + (card.goods || []).length + " 条 · 坑 " + (card.bads || []).length + " 条";
  }

  /* 一行事项：勾选框 / 要做什么 / 预计 / 删除，下面一行写理由 */
  function ckRow(it) {
    return (
      '<div class="ck-row' +
      (it.done ? " done" : "") +
      '" data-item="' +
      it.id +
      '">' +
      '<div class="ck-line">' +
      '<span class="ck-box' +
      (it.done ? " on" : "") +
      '" data-ckdone="' +
      it.id +
      '"></span>' +
      '<span class="ck-text" contenteditable="false" spellcheck="false" data-cktext="' +
      it.id +
      '" data-ph="要做什么">' +
      esc(it.text) +
      "</span>" +
      '<span class="ck-est" contenteditable="false" spellcheck="false" data-ckest="' +
      it.id +
      '" data-ph="3天">' +
      esc(it.est) +
      "</span>" +
      '<span class="ck-del" data-ckdel="' +
      it.id +
      '" title="删除这一项">×</span>' +
      "</div>" +
      '<div class="ck-why" contenteditable="false" spellcheck="false" data-ckwhy="' +
      it.id +
      '" data-ph="为什么值得做（可留空）">' +
      esc(it.why) +
      "</div></div>"
    );
  }

  function checklistBody(card) {
    const groups = S.sheetGroups(card);
    let html = '<div class="ck-groups">';
    groups.forEach((g) => {
      const items = g.items || [];
      const days = Math.round(items.reduce((s, i) => s + estDays(i.est), 0));
      const open = g.open !== false;
      html +=
        '<div class="ck-group" data-cgroup="' +
        g.id +
        '"><div class="ck-ghead">' +
        '<span class="ck-caret' +
        (open ? "" : " closed") +
        '" data-ckgopen="' +
        g.id +
        '">▾</span>' +
        '<span class="ck-gname" contenteditable="false" spellcheck="false" data-ckgname="' +
        g.id +
        '" data-ph="这一层叫什么">' +
        esc(g.name) +
        "</span>" +
        '<span class="ck-gsum">' +
        items.length +
        " 项" +
        (days ? " · 约 " + days + " 天" : "") +
        "</span>" +
        '<span class="ck-gdel" data-ckgdel="' +
        g.id +
        '" title="删除这一层">×</span></div>';
      if (open) {
        html += '<div class="ck-rows">' + items.map(ckRow).join("") + "</div>";
        html += '<div class="ck-add" data-ckadd="' + g.id + '">＋ 加一项</div>';
      }
      html += "</div>";
    });
    html += '</div><div class="ck-add-group" data-ckaddgroup="1">＋ 加一个层级</div>';
    return html;
  }

  function lessonBody(card) {
    const b = S.board();
    const sources = (card.sources || [])
      .map((id) => b.cards.find((c) => c.id === id))
      .filter((c) => c && c.type === "video");
    let thumbs = "";
    sources.forEach((c) => {
      thumbs +=
        '<div class="ls-thumb" data-goto="' +
        c.id +
        '" data-lssrc="' +
        c.id +
        '" title="' +
        esc(c.title || "") +
        '">' +
        (c.cover
          ? '<img src="' +
            esc(c.cover) +
            '" alt="" draggable="false" referrerpolicy="no-referrer">'
          : '<span class="ls-thumb-ph">无封面</span>') +
        '<span class="ls-thumb-name">' +
        esc(c.title || "未命名") +
        "</span></div>";
    });

    function sec(key, title, list) {
      let rows = "";
      list.forEach((it) => {
        rows +=
          '<div class="ls-item" data-lsrow="' +
          key +
          ":" +
          it.id +
          '">' +
          '<span class="ls-dot"></span>' +
          '<span class="ls-text" contenteditable="false" spellcheck="false" data-lsitem="' +
          key +
          ":" +
          it.id +
          '" data-ph="写一条">' +
          esc(it.text) +
          "</span></div>";
      });
      return (
        '<div class="ls-sec ls-' +
        key +
        '"><div class="ls-sec-h">' +
        title +
        '</div><div class="ls-list">' +
        (rows || '<div class="ls-hint">右键这里，加一条</div>') +
        "</div></div>"
      );
    }

    return (
      '<div class="ls-src" data-lsdrop="1">' +
      '<div class="ls-src-h">作品来源' +
      (sources.length
        ? '<span class="ls-src-n">' + sources.length + " 个</span>"
        : '<span class="ls-src-tip">把视频卡片拖到这里</span>') +
      '</div><div class="ls-thumbs">' +
      (thumbs || '<div class="ls-empty">还没有来源</div>') +
      "</div></div>" +
      '<div class="ls-pre-band"><div class="ls-pre-h">前提</div>' +
      '<div class="ls-pre" contenteditable="false" spellcheck="false" data-lspremise="1" data-ph="什么团队规模、品类、预算、周期下成立">' +
      esc(card.premise) +
      "</div></div>" +
      '<div class="ls-cols">' +
      sec("good", "有效的做法", card.goods || []) +
      sec("bad", "踩过的坑", card.bads || []) +
      "</div>"
    );
  }

  function sheetEl(card) {
    const el = document.createElement("div");
    el.className = "card card-sheet sheet-" + card.type;
    el.dataset.id = card.id;
    el.style.left = card.x + "px";
    el.style.top = card.y + "px";
    el.style.width = (card.w || 400) + "px";
    el.style.height = S.cardHeight(card) + "px";
    if (card.type === "checklist") {
      el.innerHTML =
        '<div class="lb-title ck-title">行动清单</div>' +
        '<div class="lb-project"><span class="lb-project-label">项目名称：</span>' +
        '<span class="lb-project-val" contenteditable="false" spellcheck="false" data-ckproject="1">' +
        esc(card.project || "") +
        "</span></div>" +
        '<div class="sheet-body">' +
        checklistBody(card) +
        "</div>" +
        '<div class="sheet-foot">' +
        sheetFoot(card) +
        "</div>" +
        PORTS +
        RZ;
      return el;
    }
    if (card.type === "lesson") {
      el.innerHTML =
        '<div class="lb-title" contenteditable="false" spellcheck="false" data-sheettitle="1">' +
        esc(card.title || "案例标题") +
        "</div>" +
        '<div class="lb-project"><span class="lb-project-label">拆解对象：</span>' +
        '<span class="lb-project-val" contenteditable="false" spellcheck="false" data-lbproject="1">' +
        esc(card.project) +
        "</span></div>" +
        '<div class="ls-body">' +
        lessonBody(card) +
        "</div>" +
        '<div class="sheet-foot">' +
        sheetFoot(card) +
        "</div>" +
        PORTS +
        RZ;
      return el;
    }
    el.innerHTML =
      '<div class="sheet-head">' +
      '<span class="sheet-badge">' +
      SHEET_BADGE[card.type] +
      "</span>" +
      '<span class="sheet-title" contenteditable="false" spellcheck="false" data-sheettitle="1" data-ph="给这张卡起个名">' +
      esc(card.title) +
      "</span></div>" +
      '<div class="sheet-body">' +
      (card.type === "checklist" ? checklistBody(card) : "") +
      "</div>" +
      '<div class="sheet-foot">' +
      sheetFoot(card) +
      "</div>" +
      PORTS +
      RZ;
    return el;
  }

  window.Board = {
    mount,
    render,
    renderGroups,
    renderCards,
    renderEdges,
    updateEdges,
    markSelection,
    applyView,
    setView,
    getView,
    screenToWorld,
    viewportSize,
    cardRect,
    cardEl: (card, index) => cardEl(card, index),
    layoutSheet,
    sheetWires,
    sheetBounds,
    draftWire,
    clearDraftWire,
    sheetFoot,
    groupBounds,
    rectOf,
    unionRect,
    zoomAt,
    fitRect,
    fitAll,
    worldRectToScreenRect,
    setDraft,
    clearDraft,
    els,
  };
})();
