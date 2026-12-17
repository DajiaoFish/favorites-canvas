/* cover.js — 封面下载与落盘（Node 18+）
   给构建期脚本 tools/localize-covers.js 用，也可以被桌面端主进程直接 require。
   只做四件事：下载、校验是不是真图、量出宽高、原子写到 assets/covers/。 */
"use strict";

const fs = require("fs");
const fsp = fs.promises;
const path = require("path");
const crypto = require("crypto");

const REFERER = "https://www.douyin.com/";
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const MIN_BYTES = 800;
/* 低于这个尺寸的多半是头像 / 占位图，不是真封面 */
const MIN_SIDE = 80;

class CoverError extends Error {
  constructor(kind, message) {
    super(message);
    this.name = "CoverError";
    this.kind = kind; /* expired | gone | transient | notimage */
  }
  /* 链接过期和 404 重试也没用；只有网络抖动值得再试 */
  get retryable() {
    return this.kind === "transient";
  }
}

/* ── 格式嗅探：不看 Content-Type，只认文件头 ─────────── */
function sniff(buf) {
  if (!buf || buf.length < 16) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: "jpg", mime: "image/jpeg" };
  }
  if (buf[0] === 0x89 && buf.slice(1, 4).toString("latin1") === "PNG") {
    return { ext: "png", mime: "image/png" };
  }
  if (
    buf.slice(0, 4).toString("latin1") === "RIFF" &&
    buf.slice(8, 12).toString("latin1") === "WEBP"
  ) {
    return { ext: "webp", mime: "image/webp" };
  }
  const head3 = buf.slice(0, 3).toString("latin1");
  if (head3 === "GIF") return { ext: "gif", mime: "image/gif" };
  if (buf.slice(4, 8).toString("latin1") === "ftyp") {
    const brand = buf.slice(8, 12).toString("latin1");
    if (brand === "avif" || brand === "avis") return { ext: "avif", mime: "image/avif" };
  }
  return null;
}

/* ── 尺寸：webp / jpeg / png / gif 手解文件头，不引三方库 ── */
function imageSize(buf) {
  const fmt = sniff(buf);
  if (!fmt) return null;
  try {
    if (fmt.ext === "png") {
      return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
    }
    if (fmt.ext === "gif") {
      return { w: buf.readUInt16LE(6), h: buf.readUInt16LE(8) };
    }
    if (fmt.ext === "jpg") return jpegSize(buf);
    if (fmt.ext === "webp") return webpSize(buf);
  } catch (err) {
    return null;
  }
  return null;
}

function jpegSize(buf) {
  let i = 2;
  while (i < buf.length - 9) {
    if (buf[i] !== 0xff) {
      i += 1;
      continue;
    }
    const marker = buf[i + 1];
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2;
      continue;
    }
    const len = buf.readUInt16BE(i + 2);
    const isSOF =
      marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSOF) {
      return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
    }
    i += 2 + len;
  }
  return null;
}

function webpSize(buf) {
  const chunk = buf.slice(12, 16).toString("latin1");
  if (chunk === "VP8X") {
    return {
      w: 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16)),
      h: 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16)),
    };
  }
  if (chunk === "VP8L") {
    const bits = (buf[21] | (buf[22] << 8) | (buf[23] << 16) | (buf[24] << 24)) >>> 0;
    return { w: 1 + (bits & 0x3fff), h: 1 + ((bits >>> 14) & 0x3fff) };
  }
  if (chunk === "VP8 ") {
    return {
      w: buf.readUInt16LE(26) & 0x3fff,
      h: buf.readUInt16LE(28) & 0x3fff,
    };
  }
  return null;
}

/* ── 下载一张 ─────────────────────────────────────── */
async function fetchCover(url, opts) {
  const timeout = (opts && opts.timeout) || 20000;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  let res;
  try {
    res = await fetch(url, {
      redirect: "follow",
      signal: ctrl.signal,
      headers: {
        "user-agent": UA,
        referer: REFERER,
        accept: "image/webp,image/apng,image/*,*/*;q=0.8",
      },
    });
  } catch (err) {
    throw new CoverError("transient", "网络断了：" + (err && err.message ? err.message : err));
  } finally {
    clearTimeout(timer);
  }

  if (res.status === 401 || res.status === 403) {
    throw new CoverError("expired", "链接签过期了（HTTP " + res.status + "）");
  }
  if (res.status === 404 || res.status === 410) {
    throw new CoverError("gone", "封面被删了（HTTP " + res.status + "）");
  }
  if (!res.ok) throw new CoverError("transient", "HTTP " + res.status);

  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < MIN_BYTES) {
    throw new CoverError("notimage", "文件太小（" + buf.length + " 字节）");
  }
  const fmt = sniff(buf);
  if (!fmt) throw new CoverError("notimage", "回来的不是图片");
  const size = imageSize(buf);
  if (!size || !size.w || !size.h) throw new CoverError("notimage", "量不出宽高");
  if (size.w < MIN_SIDE || size.h < MIN_SIDE) {
    throw new CoverError("notimage", "尺寸太小（" + size.w + "×" + size.h + "）");
  }
  return { buf, ext: fmt.ext, mime: fmt.mime, w: size.w, h: size.h };
}

/* ── 落盘：先写临时文件再改名，断掉也不会留半张图 ──── */
async function writeAtomic(buf, dir, name) {
  await fsp.mkdir(dir, { recursive: true });
  const dest = path.join(dir, name);
  const tmp = path.join(dir, "." + name + "." + process.pid + "." + Date.now() + ".tmp");
  await fsp.writeFile(tmp, buf);
  await fsp.rename(tmp, dest);
  return dest;
}

/* ── 卡片 → 文件名关键字 ───────────────────────────── */
function coverKey(card) {
  const url = String(card.url || "");
  const m = url.match(/(?:video|note)\/(\d{8,})/);
  if (m) return m[1];
  if (card.externalId && /^\d{6,}$/.test(String(card.externalId))) return String(card.externalId);
  const idm = String(card.id || "").match(/(\d{8,})/);
  if (idm) return idm[1];
  return crypto.createHash("sha1").update(String(card.cover || card.title || "")).digest("hex").slice(0, 12);
}

/* 目录里已有的封面：key → 文件名，用来做幂等跳过 */
async function indexExisting(dir) {
  const map = new Map();
  let names = [];
  try {
    names = await fsp.readdir(dir);
  } catch (err) {
    return map;
  }
  names.forEach((name) => {
    const m = name.match(/^douyin-(.+)\.(webp|jpg|png|gif|avif)$/);
    if (m) map.set(m[1], name);
  });
  return map;
}

/* ── 并发池 ───────────────────────────────────────── */
async function runPool(list, worker, opts) {
  const concurrency = Math.max(1, (opts && opts.concurrency) || 4);
  const gapMs = (opts && opts.gapMs) || 0;
  let cursor = 0;
  const runners = [];
  for (let i = 0; i < concurrency; i++) {
    runners.push(
      (async () => {
        while (cursor < list.length) {
          const at = cursor++;
          await worker(list[at], at);
          if (gapMs) await new Promise((r) => setTimeout(r, gapMs));
        }
      })()
    );
  }
  await Promise.all(runners);
}

/* ── 主流程：把画板里的远程封面搬到本地 ────────────── */
async function localizeCovers(cards, opts) {
  const o = opts || {};
  const dir = o.dir;
  const prefix = o.assetPrefix || "assets/covers";
  const limit = o.limit || 0;
  const onProgress = o.onProgress || function () {};

  const existing = await indexExisting(dir);
  const targets = cards.filter(
    (c) => (c.type || "video") !== "text" && /^https?:/i.test(String(c.cover || ""))
  );
  const todo = limit > 0 ? targets.slice(0, limit) : targets;

  const result = { total: targets.length, done: 0, skipped: 0, failed: [], bytes: 0 };

  await runPool(
    todo,
    async (card) => {
      const key = coverKey(card);
      const hit = existing.get(key);
      if (hit) {
        /* 已经下过：文件还在就直接复用，顺手把 ratio 按真实比例校正 */
        const file = path.join(dir, hit);
        try {
          const stat = await fsp.stat(file);
          if (stat.size > MIN_BYTES) {
            const size = imageSize(await fsp.readFile(file));
            card.coverSource = String(card.cover);
            card.cover = prefix + "/" + hit;
            if (size && size.w) card.ratio = Math.round((size.h / size.w) * 1000) / 1000;
            result.skipped += 1;
            onProgress(result, card);
            return;
          }
        } catch (err) {
          /* 文件读不了就当没下过，往下走重新下载 */
        }
      }

      let lastErr = null;
      /* 403 有可能是 CDN 抖动，只再试一次 */
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const got = await fetchCover(card.cover, { timeout: o.timeout || 20000 });
          const name = "douyin-" + key + "." + got.ext;
          await writeAtomic(got.buf, dir, name);
          existing.set(key, name);
          card.coverSource = String(card.cover);
          card.cover = prefix + "/" + name;
          card.ratio = Math.round((got.h / got.w) * 1000) / 1000;
          result.done += 1;
          result.bytes += got.buf.length;
          onProgress(result, card);
          return;
        } catch (err) {
          lastErr = err;
          const kind = err instanceof CoverError ? err.kind : "transient";
          const retry = err instanceof CoverError ? err.retryable : false;
          if (kind === "expired" && attempt === 0) {
            await new Promise((r) => setTimeout(r, 500));
            continue;
          }
          if (!retry) break;
        }
      }

      result.failed.push({
        id: card.id || "",
        title: card.title || "",
        cover: card.cover || "",
        kind: lastErr instanceof CoverError ? lastErr.kind : "transient",
        reason: lastErr && lastErr.message ? lastErr.message : String(lastErr),
      });
      onProgress(result, card);
    },
    { concurrency: o.concurrency || 4, gapMs: o.gapMs == null ? 120 : o.gapMs }
  );

  return result;
}

module.exports = {
  CoverError,
  MIN_BYTES,
  sniff,
  imageSize,
  fetchCover,
  writeAtomic,
  coverKey,
  indexExisting,
  runPool,
  localizeCovers,
};
