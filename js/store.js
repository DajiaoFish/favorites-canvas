/* store.js — 数据模型、初始布局、持久化 */
(function () {
  "use strict";

  const DB_NAME = "inspiration-board";
  const DB_VER = 1;
  const DB_STORE = "kv";
  const DB_KEY = "app-state";

  const CARD_W = 120;
  const META_H = 60;
  const TEXT_H = 112;
  const COLS = 5;
  const GAP = 12;
  const BLOCK_GAP = 320;
  const PER_BLOCK = 50;
  const ROWS_PER_BLOCK = 10;

  /* 36 色卡：横排按色相（红橙黄绿青蓝紫粉），竖排按明度（浅 / 正 / 深） */
  const PALETTE = [
    /* 浅 */
    "#FCA5A5", "#FDBA74", "#FCD34D", "#FDE68A", "#D9F99D", "#86EFAC",
    "#5EEAD4", "#7DD3FC", "#93C5FD", "#A5B4FC", "#D8B4FE", "#F9A8D4",
    /* 正 */
    "#EF4444", "#F97316", "#F59E0B", "#EAB308", "#84CC16", "#22C55E",
    "#14B8A6", "#0EA5E9", "#3B82F6", "#6366F1", "#A855F7", "#EC4899",
    /* 深 */
    "#B91C1C", "#C2410C", "#B45309", "#A16207", "#4D7C0F", "#15803D",
    "#0F766E", "#0369A1", "#1D4ED8", "#4338CA", "#7E22CE", "#BE185D",
  ];
  /* 新建分组的默认色：从正色那一排里取，够清楚 */
  const GROUP_COLORS = ["#EF4444", "#22C55E", "#3B82F6", "#A855F7", "#F59E0B", "#14B8A6"];

  let uidSeed = 0;
  function uid(prefix) {
    uidSeed += 1;
    return prefix + "_" + Date.now().toString(36) + "_" + uidSeed.toString(36);
  }

  /* ── 卡片几何 ─────────────────────────────────────── */
  /* 手绘外框宽度：画在卡片外面，不占内容宽度 */
  const CARD_BORDER = 4;

  /* 封面区高度：由卡片宽度和原始比例算出 */
  function coverHeight(card) {
    return Math.round((card.w || CARD_W) * (card.ratio || 1.3333));
  }

  /* 卡片总高：显式高度优先（文本框可自由拉高），否则按比例推算。
     渲染时会把这个值写成 DOM 的 height，保证模型和画面永远一致，
     连线端点、分组包围盒才不会算到卡片肚子里。 */
  function cardHeight(card) {
    if (card.h) return Math.round(card.h);
    if (card.type === "text") return TEXT_H;
    const coverH = coverHeight(card);
    return card.type === "image" ? coverH : coverH + META_H;
  }

  /* ── 初始布局：5 列，行高随该行最高卡 ─────────────── */
  function layoutCards(cards) {
    const ordered = cards.slice().sort((a, b) => a.order - b.order);
    for (let b = 0; b * PER_BLOCK < ordered.length; b++) {
      const blockX = b * (COLS * CARD_W + (COLS - 1) * GAP + BLOCK_GAP);
      let y = 0;
      for (let r = 0; r < ROWS_PER_BLOCK; r++) {
        const row = ordered.slice(b * PER_BLOCK + r * COLS, b * PER_BLOCK + r * COLS + COLS);
        if (!row.length) break;
        let maxH = 0;
        row.forEach((card, i) => {
          if (card.x === null || card.x === undefined) {
            card.x = blockX + i * (CARD_W + GAP);
            card.y = y;
          }
          maxH = Math.max(maxH, cardHeight(card));
        });
        y += maxH + GAP;
      }
    }
  }

  /* ── 分类：区块 ───────────────────────────────────── */
  function blockOf(card) {
    return Math.floor(card.order / PER_BLOCK);
  }

  /* ── 分享文案解析 ─────────────────────────────────── */
  const NOISE_PREFIX = /^\d+(\.\d+)?\s*[A-Za-z0-9]{0,4}\s*[:\/]\s*/;
  const NOISE_TEXT = [
    /复制打开抖音[，,]?\s*看看/,
    /复制此链接[，,]?\s*打开\s*Dou\s*音\s*搜索[，,]?\s*直接观看视频[！!]?/i,
    /打开\s*Dou\s*音\s*搜索[，,]?\s*直接观看视频[！!]?/i,
    /^\s*看看/,
  ];

  function parseShareLines(text) {
    return String(text)
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map(parseShareLine)
      .filter(Boolean);
  }

  function parseShareLine(line) {
    const urlMatch = line.match(/https?:\/\/[^\s，。,；;）)】"'<>`「」《》]+/);
    const url = urlMatch ? urlMatch[0] : "";
    if (!url && line.replace(/\s/g, "").length < 2) return null;

    const authorMatch = line.match(/【([^】]{1,24})】/);
    let author = authorMatch ? authorMatch[1].replace(/的作品$/, "").trim() : "";
    if (!author) {
      const named = line.match(/(?:原文作者|作者)[：:]\s*([^\s，,。；;、]{1,12}(?:\s+[^\s，,。；;、]{1,12})?)/);
      if (named) author = named[1].trim();
    }

    const tags = [];
    const tagRe = /[#＃]\s*([^\s#＃，,、]{1,16})/g;
    let m;
    while ((m = tagRe.exec(line))) tags.push(m[1]);

    let title = line;
    if (url) title = title.replace(url, " ");
    if (authorMatch) title = title.replace(authorMatch[0], " ");
    title = title.replace(/[#＃]\s*[^\s#＃，,、]{1,16}/g, " ");
    NOISE_TEXT.forEach((re) => (title = title.replace(re, " ")));
    title = title.replace(NOISE_PREFIX, " ");
    title = title.replace(/\s+/g, " ").trim();
    title = title.replace(/^的(图文|视频)?作品[，,：:\s]*/, "").trim();
    title = title.replace(/^[，,：:、\s]+/, "").trim();
    /* 砍掉开头的口令前缀 "7.12 B@T.yG 09/17 :4pm Slc:/"；
       纯数字开头（"95后小伙…"）是标题本身，别砍 */
    const firstCjk = title.search(/[\u4e00-\u9fa5]/);
    if (firstCjk > 0 && /[A-Za-z@/:.\\_]/.test(title.slice(0, firstCjk))) {
      title = title.slice(firstCjk);
    }
    /* 砍掉尾部的署名与原文标题 */
    title = title.replace(/(?:原文作者|作者|原题)[：:][\s\S]*$/, " ").trim();
    title = title.replace(/[`´"“”]/g, " ").replace(/\s+/g, " ").trim();
    if (title.length > 90) title = title.slice(0, 90) + "…";

    let id = "";
    /* 只剩一串链接时不要把它当标题 */
    if (/^https?:\/\//.test(title) || /douyin\.com/.test(title)) title = "";
    const longMatch = url.match(/douyin\.com\/(?:video|note)\/(\d{8,})/);
    if (longMatch) id = longMatch[1];

    return {
      url,
      author,
      title,
      tags: Array.from(new Set(tags)),
      externalId: id,
    };
  }

  /* ── 卡片工厂 ─────────────────────────────────────── */
  function makeCard(partial, index) {
    const type = partial.type || "video";
    return Object.assign(
      {
        id: uid("card"),
        type,
        order: index,
        addedAt: Date.now(),
        batchId: "",
        x: null,
        y: null,
        title: "",
        author: "",
        tags: [],
        cover: "",
        ratio: 1.3333,
        w: CARD_W,
        url: "",
        duration: 0,
        h: 0,
        text: "",
        block: Math.floor(index / PER_BLOCK),
      },
      partial,
      { order: index }
    );
  }

  /* ── 示例数据 ─────────────────────────────────────── */
  const DEMO_SEED = [
    ["我家 30㎡ 的收纳改造全记录", "收纳研究所", 1.3333, ["收纳"]],
    ["三分钟学会叠衣服，衣柜直接多一倍", "整理师阿May", 1.3333, ["收纳"]],
    ["配色公式：这几个色怎么搭都不土", "色彩笔记", 1.3333, ["配色"]],
    ["为什么你的排版总是很挤", "排版小林", 1.3333, ["排版"]],
    ["手机拍出电影感的 5 个设置", "随手拍", 1.3333, ["摄影"]],
    ["用一张纸讲清楚什么是留白", "排版小林", 1.3333, ["排版"]],
    ["咖啡渍也能做成纹理素材", "手工日常", 1.3333, ["手工"]],
    ["这类字体千万别用在小屏上", "字体观察", 1.3333, ["排版"]],
    ["十分钟做一张海报", "设计速写", 1.3333, ["设计"]],
    ["把杂乱的桌面清空的思路", "收纳研究所", 1.3333, ["收纳"]],
    ["低饱和配色的三个陷阱", "色彩笔记", 1.3333, ["配色"]],
    ["旧衣服改成收纳袋", "手工日常", 1.3333, ["手工"]],
  ];

  /* 早前版本会往示例画板里自动塞一张教程卡，用户要自己放，这里清掉 */
  const GUIDE_ID = "card_demo_guide";

  function buildDemoBoard() {
    const cards = DEMO_SEED.map(([title, author, ratio, tags], i) =>
      makeCard(
        {
          title,
          author,
          ratio,
          tags,
          url: "https://www.douyin.com/",
          duration: 30 + i * 7,
        },
        i
      )
    );
    layoutCards(cards);

    const groups = [];
    const edges = [];

    const g1Ids = cards.slice(5, 10).map((c) => c.id);
    groups.push({
      id: uid("group"),
      name: "排版参考",
      color: GROUP_COLORS[0],
      memberIds: g1Ids,
    });
    const g2Ids = [cards[0].id, cards[1].id];
    groups.push({
      id: uid("group"),
      name: "配色灵感",
      color: GROUP_COLORS[1],
      memberIds: g2Ids,
    });

    edges.push({
      id: uid("edge"),
      from: { type: "card", id: cards[3].id },
      to: { type: "card", id: cards[5].id },
    });
    edges.push({
      id: uid("edge"),
      from: { type: "group", id: groups[1].id },
      to: { type: "card", id: cards[3].id },
    });

    return {
      id: "board_demo",
      name: "示例画板",
      cards,
      groups,
      edges,
      view: { x: 80, y: 60, scale: 0.9 },
    };
  }

  function blankBoard(name, folderId) {
    return {
      id: uid("board"),
      name: name || "我的画板",
      folderId: folderId || "",
      cards: [],
      groups: [],
      edges: [],
      view: { x: 120, y: 90, scale: 1 },
    };
  }

  /* ── 持久化 ───────────────────────────────────────── */
  let dbPromise = null;
  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VER);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(DB_STORE)) db.createObjectStore(DB_STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      setTimeout(() => reject(new Error("idb-timeout")), 2500);
    });
    return dbPromise;
  }

  async function idbGet(key) {
    try {
      const db = await openDB();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(DB_STORE, "readonly");
        const req = tx.objectStore(DB_STORE).get(key);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    } catch (e) {
      return null;
    }
  }

  async function idbSet(key, value) {
    try {
      const db = await openDB();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(DB_STORE, "readwrite");
        tx.objectStore(DB_STORE).put(value, key);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error);
      });
    } catch (e) {
      return false;
    }
  }

  /* ── 状态 ─────────────────────────────────────────── */
  const state = {
    boards: [],
    folders: [],
    activeBoardId: "",
    selection: [],
  };

  function board() {
    return state.boards.find((b) => b.id === state.activeBoardId) || state.boards[0];
  }

  let saveTimer = null;
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      idbSet(DB_KEY, {
        boards: state.boards,
        folders: state.folders,
        activeBoardId: state.activeBoardId,
      });
    }, 400);
  }

  async function init() {
    seed();
    const loaded = await idbGet(DB_KEY);
    if (!loaded || !loaded.boards || !loaded.boards.length) return false;
    state.boards = loaded.boards;
    state.folders = Array.isArray(loaded.folders) ? loaded.folders : [];
    /* 收藏夹被删过、或者是更老的数据：指向不存在的地方就退回根层 */
    state.folders.forEach((f) => {
      if (f.parentId && !state.folders.some((x) => x.id === f.parentId)) f.parentId = "";
    });
    state.boards.forEach((bd) => {
      if (bd.folderId && !state.folders.some((x) => x.id === bd.folderId)) bd.folderId = "";
    });
    state.activeBoardId = loaded.activeBoardId || loaded.boards[0].id;
    if (!state.boards.some((b) => b.id === state.activeBoardId)) {
      state.activeBoardId = state.boards[0].id;
    }
    /* 示例画板被存成空板时，重新灌一次，避免用户打开就是白屏 */
    const demo = state.boards.find((b) => b.id === "board_demo");
    if (demo && demo.cards.length === 0) {
      const fresh = buildDemoBoard();
      demo.cards = fresh.cards;
      demo.groups = fresh.groups;
      demo.edges = fresh.edges;
      demo.view = fresh.view;
    }
    /* 示例画板是给新用户看的使用说明：万一被删了，自动补一块回来，永远都在 */
    if (!state.boards.some((b) => b.id === "board_demo")) {
      state.boards.unshift(buildDemoBoard());
      save();
    }
    /* 之前自动塞进示例画板的教程卡，用户要自己放，这里清掉 */
    const demoNow = state.boards.find((b) => b.id === "board_demo");
    if (demoNow && (demoNow.cards || []).some((c) => c.id === GUIDE_ID)) {
      demoNow.cards = demoNow.cards.filter((c) => c.id !== GUIDE_ID);
      save();
    }
    /* 老数据没有入库时间：补一个，左侧区块才显示得出日期 */
    state.boards.forEach((bd) => {
      (bd.cards || []).forEach((c) => {
        if (!c.addedAt) c.addedAt = Date.now();
      });
    });
    return true;
  }

  /* 同步出示例画板，首屏不必等 IndexedDB */
  function seed() {
    if (state.boards.length) return state;
    const demo = buildDemoBoard();
    state.boards = [demo];
    state.activeBoardId = demo.id;
    return state;
  }

  function updateCard(id, patch) {
    const cur = board();
    if (!cur) return null;
    const card = cur.cards.find((c) => c.id === id);
    if (!card) return null;
    Object.assign(card, patch);
    save();
    return card;
  }

  function resetDemo() {
    const demo = buildDemoBoard();
    const existing = state.boards.find((b) => b.id === "board_demo");
    if (existing) {
      existing.cards = demo.cards;
      existing.groups = demo.groups;
      existing.edges = demo.edges;
      existing.view = demo.view;
      state.activeBoardId = existing.id;
    } else {
      state.boards.unshift(demo);
      state.activeBoardId = demo.id;
    }
    state.selection = [];
    save();
    return demo;
  }

  function newBoard(name, folderId) {
    const b = blankBoard(name || "我的画板 " + (state.boards.length), folderId);
    state.boards.push(b);
    state.activeBoardId = b.id;
    state.selection = [];
    save();
    return b;
  }

  /* ── 收藏夹（文件夹）───────────────────────────────
     画板挂在 folderId 上，空字符串就是根层；
     收藏夹自己有 parentId，可以一层套一层 */
  function folderById(id) {
    return state.folders.find((f) => f.id === id) || null;
  }

  /* 收藏夹的完整路径，顶栏下拉用它当分组名 */
  function folderPath(id) {
    const names = [];
    let cur = folderById(id);
    let guard = 0;
    while (cur && guard < 40) {
      names.unshift(cur.name || "未命名收藏夹");
      cur = folderById(cur.parentId || "");
      guard += 1;
    }
    return names;
  }

  /* 这个收藏夹里一共有几张画板（子收藏夹也算） */
  function folderBoardCount(id) {
    let n = state.boards.filter((bd) => (bd.folderId || "") === id).length;
    state.folders
      .filter((f) => (f.parentId || "") === id)
      .forEach((f) => {
        n += folderBoardCount(f.id);
      });
    return n;
  }

  function newFolder(name, parentId) {
    const f = {
      id: uid("folder"),
      name: name || "新收藏夹",
      parentId: folderById(parentId) ? parentId : "",
      collapsed: false,
    };
    state.folders.push(f);
    save();
    return f;
  }

  /* 画板挪位置：folderId 传空字符串就是回根层 */
  function moveBoard(boardId, folderId) {
    const bd = state.boards.find((x) => x.id === boardId);
    if (!bd) return false;
    const next = folderById(folderId) ? folderId : "";
    if ((bd.folderId || "") === next) return false;
    bd.folderId = next;
    save();
    return true;
  }

  /* 某个收藏夹是不是在另一个收藏夹的子孙链上 */
  function isUnder(folderId, maybeAncestorId) {
    let cur = folderById(folderId);
    let guard = 0;
    while (cur && guard < 40) {
      if (cur.id === maybeAncestorId) return true;
      cur = folderById(cur.parentId || "");
      guard += 1;
    }
    return false;
  }

  function moveFolder(folderId, parentId) {
    const f = folderById(folderId);
    if (!f) return false;
    const next = folderById(parentId) ? parentId : "";
    /* 不能塞进自己或自己的子孙里，不然树就成环了 */
    if (next && (next === folderId || isUnder(next, folderId))) return false;
    if ((f.parentId || "") === next) return false;
    f.parentId = next;
    save();
    return true;
  }

  /* 删收藏夹不删画板：里面的画板和子收藏夹原样提到上一级 */
  function removeFolder(folderId) {
    const f = folderById(folderId);
    if (!f) return;
    const up = f.parentId || "";
    state.boards.forEach((bd) => {
      if ((bd.folderId || "") === folderId) bd.folderId = up;
    });
    state.folders.forEach((x) => {
      if ((x.parentId || "") === folderId) x.parentId = up;
    });
    state.folders = state.folders.filter((x) => x.id !== folderId);
    save();
  }

  function nextOrder(b) {
    return b.cards.reduce((max, c) => Math.max(max, c.order), -1) + 1;
  }

  /* 一次导入 = 一个批次：卡片拖散、重新分组之后，批次身份还认得出来 */
  function newBatchId() {
    return "batch_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6);
  }

  function addCards(partials, opts) {
    const b = board();
    const opts2 = opts || {};
    const base = nextOrder(b);
    const batchId = opts2.batchId || newBatchId();
    const created = partials.map((p, i) =>
      makeCard(Object.assign({}, p, { batchId: p.batchId || batchId }), base + i)
    );
    b.cards.push(...created);
    layoutCards(b.cards);
    save();
    return created;
  }

  function addTextCard(text, x, y) {
    const b = board();
    const card = makeCard({ type: "text", text: text || "双击编辑文字", h: TEXT_H }, nextOrder(b));
    card.x = x;
    card.y = y;
    b.cards.push(card);
    save();
    return card;
  }

  /* 纯文本：没有卡片外壳的一段字，直接摆在画布上 */
  function addPlainText(x, y) {
    const b = board();
    const card = makeCard(
      { type: "text", plain: 1, text: "双击编辑文字", w: 260, h: 72, fs: 1.6 },
      nextOrder(b)
    );
    card.x = x;
    card.y = y;
    b.cards.push(card);
    save();
    return card;
  }

  /* 整理卡：行动清单。按「面」分层，每层里是带勾选的事项 */
  function addChecklist(x, y) {
    const b2 = board();
    const card = makeCard({ type: "checklist", w: 620, h: 620 }, nextOrder(b2));
    card.x = x;
    card.y = y;
    card.title = "行动清单";
    card.project = "我的计划";
    card.groups = [
      {
        id: uid("grp"),
        name: "玩法层",
        open: true,
        items: [{ id: uid("it"), text: "", est: "", why: "", done: false }],
      },
      {
        id: uid("grp"),
        name: "美术层",
        open: true,
        items: [{ id: uid("it"), text: "", est: "", why: "", done: false }],
      },
    ];
    card.sources = [];
    b2.cards.push(card);
    save();
    return card;
  }

  /* 老数据只有扁平的 items，打开时折进一个默认层里 */
  function sheetGroups(card) {
    if (!card.groups) {
      card.groups = [
        { id: uid("grp"), name: "默认层级", open: true, items: card.items || [] },
      ];
      delete card.items;
    }
    return card.groups;
  }

  /* 整理卡：灵感逻辑板。左侧点线面体导轨，右侧是自由摆放的工作区 */
  function addLogicBoard(x, y) {
    const b2 = board();
    const card = makeCard({ type: "logicboard", w: 1620, h: 1080 }, nextOrder(b2));
    card.x = x;
    card.y = y;
    card.title = "点线面体 · 灵感逻辑板";
    card.project = "";
    b2.cards.push(card);
    save();
    return card;
  }

  /* 思考板：系统设计板。七个固定分区，像一张白板草稿纸 */
  function addDesignBoard(x, y) {
    const b2 = board();
    const card = makeCard({ type: "designboard", w: 1360, h: 880 }, nextOrder(b2));
    card.x = x;
    card.y = y;
    card.title = "系统设计板";
    card.project = "";
    card.fields = {
      questions: "",
      notes: "",
      thoughts: "",
      features: "",
      api: "",
      data: "",
      cap: { now: "", people: "", cycle: "", assets: "", after: "" },
    };
    b2.cards.push(card);
    save();
    return card;
  }

  /* 思考板：管线拆解板。竖向流水线，左侧注记，右侧旁路 */
  function addPipeline(x, y) {
    const b2 = board();
    const card = makeCard({ type: "pipeline", w: 980, h: 1080 }, nextOrder(b2));
    card.x = x;
    card.y = y;
    card.title = "管线拆解板";
    card.project = "";
    card.output = "成片 · 90 秒（输出）";
    card.inputs = [
      { id: uid("ppin"), name: "选题" },
      { id: uid("ppin"), name: "脚本" },
    ];
    card.stages = [
      { id: uid("pp"), name: "分镜", note: "15 镜 · 每镜 4–6 秒", optional: false },
      { id: uid("pp"), name: "配音", note: "语速 5.2 字/秒", optional: false },
      { id: uid("pp"), name: "卡点剪辑", note: "每 8 秒换一次画面", optional: false },
      { id: uid("pp"), name: "调色 / 字幕包装", note: "冷调 LUT + 字幕条", optional: false },
      { id: uid("pp"), name: "删减", note: "成片超时才会用", optional: true },
    ];
    card.track = "BGM · 全程旁路";
    b2.cards.push(card);
    save();
    return card;
  }

  /* 思考板：结构框图卡。嵌套容器 + ×N + 旁路箭头 */
  function addDiagram(x, y) {
    const b2 = board();
    const card = makeCard({ type: "diagram", w: 920, h: 980 }, nextOrder(b2));
    card.x = x;
    card.y = y;
    card.title = "结构框图卡";
    card.project = "";
    card.output = "输出：本局结算";
    card.inputs = [
      { id: uid("dgin"), name: "手指点按" },
      { id: uid("dgin"), name: "随机掉落事件" },
    ];
    card.nodes = [
      { id: uid("dg"), name: "判定：点中即消", kind: "blue" },
      { id: uid("dg"), name: "叠加：得分累计", kind: "tan" },
      { id: uid("dg"), name: "反馈：震屏 + 音效", kind: "blue" },
      { id: uid("dg"), name: "叠加：连击倍率", kind: "tan" },
    ];
    card.legend = "弯折箭头 = 原输入绕过本级，原样叠加到结果里";
    b2.cards.push(card);
    save();
    return card;
  }

  /* 思考板：面积占比图。一条按占比切开的横条，下面逐段落格 */
  function addRatio(x, y) {
    const b2 = board();
    const card = makeCard({ type: "ratio", w: 980, h: 620 }, nextOrder(b2));
    card.x = x;
    card.y = y;
    card.title = "面积占比图";
    card.project = "";
    card.duration = 90; /* 总时长（秒），百分比按面积算，秒数由它换算 */
    /* 面积 = 占比：sx/sy/sw/sh 为空时按占比自动铺，拖过之后就按存的位置 */
    card.segs = [
      {
        id: uid("rt"),
        name: "正文",
        pct: 52,
        subs: [
          { id: uid("sb"), name: "要点一", sec: 20 },
          { id: uid("sb"), name: "要点二", sec: 15 },
          { id: uid("sb"), name: "要点三", sec: 12 },
        ],
      },
      { id: uid("rt"), name: "钩子", pct: 9, subs: [] },
      { id: uid("rt"), name: "铺垫", pct: 17, subs: [] },
      { id: uid("rt"), name: "反转", pct: 11, subs: [] },
      { id: uid("rt"), name: "收尾", pct: 11, subs: [] },
    ];
    b2.cards.push(card);
    save();
    return card;
  }

  /* 思考板：九格爆款拆解。五列七块 + 结尾引导 / 可复用点 两条通栏 */
  function addNine(x, y) {
    const b2 = board();
    const card = makeCard({ type: "nine", w: 1060, h: 900 }, nextOrder(b2));
    card.x = x;
    card.y = y;
    card.title = "九格爆款拆解";
    card.project = "";
    /* 五列：1/3/5 列各一整块跨两行，2/4 列各上下两块 */
    card.cells = [
      { id: uid("nv"), col: 0, row: 0, span: 2, title: "标题勾子", text: "" },
      { id: uid("nv"), col: 1, row: 0, span: 1, title: "开头留人", text: "" },
      { id: uid("nv"), col: 1, row: 1, span: 1, title: "", text: "" },
      { id: uid("nv"), col: 2, row: 0, span: 2, title: "核心：\n一句话：凭什么成立", text: "" },
      { id: uid("nv"), col: 3, row: 0, span: 1, title: "结构节奏", text: "" },
      { id: uid("nv"), col: 3, row: 1, span: 1, title: "", text: "" },
      { id: uid("nv"), col: 4, row: 0, span: 2, title: "互动结构", text: "" },
    ];
    card.cta = "";
    card.reuse = "";
    b2.cards.push(card);
    save();
    return card;
  }

  /* 整理卡：经验卡。前提 / 有效的做法 / 踩过的坑，来源靠拖视频卡片进来 */
  function addLesson(x, y) {
    const b2 = board();
    const card = makeCard({ type: "lesson", w: 760, h: 760 }, nextOrder(b2));
    card.x = x;
    card.y = y;
    card.title = "案例标题";
    card.premise = "";
    card.goods = [{ id: uid("it"), text: "" }];
    card.bads = [{ id: uid("it"), text: "" }];
    card.sources = [];
    b2.cards.push(card);
    save();
    return card;
  }

  /* 思考板：甘特图。团队 / 任务 / 时间条，红线是「今天」，能左右拖 */
  function addGantt(x, y) {
    const b2 = board();
    const card = makeCard({ type: "gantt", w: 1080, h: 980 }, nextOrder(b2));
    card.x = x;
    card.y = y;
    card.title = "甘特图";
    card.project = "";
    card.days = ["D1", "D2", "D3", "D4", "D5", "D6", "D7"];
    card.periods = [
      { id: uid("gp"), name: "第一周期", span: 3 },
      { id: uid("gp"), name: "第二周期", span: 2 },
      { id: uid("gp"), name: "第三周期", span: 2 },
    ];
    /* 红线的位置：单位是天，0 = 最左边，days.length = 最右边 */
    card.today = 3;
    card.groups = [
      {
        id: uid("gg"),
        name: "团队一（豆包）",
        tasks: [
          { id: uid("gt"), name: "抓 10 条对标视频文案", start: 0, len: 2, done: 1 },
          { id: uid("gt"), name: "拆钩子与结构", start: 2, len: 1, done: 0 },
          { id: uid("gt"), name: "出 3 版口播脚本", start: 3, len: 1.5, done: 0.4 },
        ],
      },
      {
        id: uid("gg"),
        name: "团队二（WorkBuddy）",
        tasks: [
          { id: uid("gt"), name: "收藏批量写入白板", start: 0, len: 2, done: 1 },
          { id: uid("gt"), name: "挂拆解卡 · 填五层", start: 2, len: 2.5, done: 0.4 },
          { id: uid("gt"), name: "汇总可复用点清单", start: 5, len: 1.4, done: 0 },
          { id: uid("gt"), name: "做封面 + 海报", start: 6, len: 1.1, done: 0 },
        ],
      },
      {
        id: uid("gg"),
        name: "团队三（Codex）",
        tasks: [
          { id: uid("gt"), name: "自动字幕 + 粗剪", start: 4, len: 1.6, done: 0 },
          { id: uid("gt"), name: "批量导出与发布脚本", start: 6, len: 1.2, done: 0 },
          { id: uid("gt"), name: "上线并回收数据", start: 6, len: 1, done: 0, milestone: true },
        ],
      },
    ];
    b2.cards.push(card);
    save();
    return card;
  }

  function addImageCard(dataUrl, ratio, x, y) {
    const b = board();
    const card = makeCard({ type: "image", cover: dataUrl, ratio: ratio || 1.3333 }, nextOrder(b));
    card.x = x;
    card.y = y;
    b.cards.push(card);
    save();
    return card;
  }

  function removeCards(ids) {
    const b = board();
    const set = new Set(ids);
    b.cards = b.cards.filter((c) => !set.has(c.id));
    b.groups.forEach((g) => {
      g.memberIds = g.memberIds.filter((id) => !set.has(id));
    });
    b.groups = b.groups.filter((g) => g.memberIds.length > 0);
    const liveGroupIds = new Set(b.groups.map((g) => g.id));
    b.edges = b.edges.filter((e) => {
      if (e.from.type === "card" && set.has(e.from.id)) return false;
      if (e.to.type === "card" && set.has(e.to.id)) return false;
      if (e.from.type === "group" && !liveGroupIds.has(e.from.id)) return false;
      if (e.to.type === "group" && !liveGroupIds.has(e.to.id)) return false;
      return true;
    });
    save();
  }

  function removeGroups(ids) {
    const b = board();
    const set = new Set(ids);
    b.groups = b.groups.filter((g) => !set.has(g.id));
    b.edges = b.edges.filter(
      (e) =>
        !(e.from.type === "group" && set.has(e.from.id)) &&
        !(e.to.type === "group" && set.has(e.to.id))
    );
    save();
  }

  function groupCards(cardIds) {
    const b = board();
    if (!cardIds.length) return null;
    const g = {
      id: uid("group"),
      name: "分组 " + (b.groups.length + 1),
      color: PALETTE[b.groups.length % PALETTE.length],
      memberIds: cardIds.slice(),
    };
    b.groups = b.groups.filter(
      (existing) => !existing.memberIds.every((id) => cardIds.includes(id))
    );
    b.groups.push(g);
    save();
    return g;
  }

  function addEdge(from, to, side, toSide) {
    const b = board();
    if (from.type === to.type && from.id === to.id) return null;
    /* 同一对卡片可以连多条线：同一处再连一次也允许，不再去重 */
    const edge = { id: uid("edge"), from, to };
    if (side) edge.fromSide = side;
    if (toSide) edge.toSide = toSide;
    b.edges.push(edge);
    save();
    return edge;
  }

  function removeEdge(id) {
    const b = board();
    b.edges = b.edges.filter((e) => e.id !== id);
    save();
  }

  /* ── 种子画板：桌面版第一次打开时灌进来的真实收藏 ── */
  function loadSeed(seedBoard) {
    if (!seedBoard || !Array.isArray(seedBoard.cards) || !seedBoard.cards.length) return null;
    const cards = seedBoard.cards.map((c, i) =>
      makeCard(Object.assign({}, c, { order: typeof c.order === "number" ? c.order : i }), i)
    );
    const board = {
      id: seedBoard.id || "board_seed",
      name: seedBoard.name || "我的收藏",
      cards: cards,
      groups: seedBoard.groups || [],
      edges: seedBoard.edges || [],
      view: seedBoard.view || { x: 80, y: 60, scale: 0.6 },
    };
    state.boards = [board];
    state.folders = [];
    state.activeBoardId = board.id;
    state.selection = [];
    save();
    return board;
  }

  window.Store = {
    CARD_W,
    CARD_BORDER,
    META_H,
    TEXT_H,
    COLS,
    GAP,
    BLOCK_GAP,
    PER_BLOCK,
    GROUP_COLORS,
    PALETTE,
    state,
    init,
    save,
    board,
    cardHeight,
    coverHeight,
    layoutCards,
    blockOf,
    parseShareLines,
    parseShareLine,
    makeCard,
    addCards,
    addTextCard,
    addPlainText,
    addChecklist,
    sheetGroups,
    addLesson,
    addLogicBoard,
    addDesignBoard,
    addPipeline,
    addDiagram,
    addRatio,
    addNine,
    addGantt,
    addImageCard,
    removeCards,
    removeGroups,
    groupCards,
    addEdge,
    removeEdge,
    seed,
    loadSeed,
    updateCard,
    newBoard,
    newFolder,
    folderById,
    folderPath,
    folderBoardCount,
    moveBoard,
    moveFolder,
    removeFolder,
    resetDemo,
    buildDemoBoard,
    uid,
  };
})();
