/* localize-covers.js — 把导出的画板 JSON 里的远程封面下载到 assets/covers/
   用法：
     node tools/localize-covers.js 画板.json                 全量下载
     node tools/localize-covers.js 画板.json --limit 10       只下前 10 张试水
     node tools/localize-covers.js 画板.json --out 新.json    指定输出文件
   重复跑同一份 JSON 是安全的：已经下过的会跳过，失败的会再试。 */
"use strict";

const fs = require("fs");
const fsp = fs.promises;
const path = require("path");
const { localizeCovers } = require("./cover");

const ROOT = path.resolve(__dirname, "..");

function parseArgs(argv) {
  const args = { input: "", out: "", limit: 0, concurrency: 4, dir: "" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--out" || a === "-o") args.out = argv[++i] || "";
    else if (a === "--limit" || a === "-l") args.limit = Number(argv[++i]) || 0;
    else if (a === "--concurrency" || a === "-c") args.concurrency = Number(argv[++i]) || 4;
    else if (a === "--dir" || a === "-d") args.dir = argv[++i] || "";
    else if (!a.startsWith("-") && !args.input) args.input = a;
  }
  return args;
}

function kb(n) {
  return (n / 1024).toFixed(0) + " KB";
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.input) {
    console.log("用法：node tools/localize-covers.js 画板.json [--limit 10] [--out 输出.json]");
    process.exit(1);
  }

  const inPath = path.resolve(process.cwd(), args.input);
  const raw = (await fsp.readFile(inPath, "utf8")).replace(/^\uFEFF/, "");
  const data = JSON.parse(raw);
  const cards = Array.isArray(data) ? data : data.cards;
  if (!Array.isArray(cards)) {
    console.error("这个 JSON 里没有 cards 数组，先确认它是从画布导出的。");
    process.exit(1);
  }

  const outPath = args.out
    ? path.resolve(process.cwd(), args.out)
    : path.join(path.dirname(inPath), path.basename(inPath, ".json") + ".localized.json");
  const dir = args.dir ? path.resolve(process.cwd(), args.dir) : path.join(ROOT, "assets", "covers");

  console.log("读入 " + cards.length + " 张卡片：" + path.basename(inPath));
  console.log("封面目录：" + dir);

  const started = Date.now();
  const result = await localizeCovers(cards, {
    dir: dir,
    assetPrefix: "assets/covers",
    limit: args.limit,
    concurrency: args.concurrency,
    gapMs: 120,
    onProgress: function (r) {
      const handled = r.done + r.skipped + r.failed.length;
      const line =
        "  进度 " + handled + "/" + (args.limit || r.total) +
        "  新下载 " + r.done + "  复用 " + r.skipped + "  失败 " + r.failed.length;
      process.stdout.write("\r" + line + "          ");
    },
  });
  process.stdout.write("\n");

  /* 没下成功的卡片保持原 cover 不动，所以导入回去画布还能联网显示 */
  const payload = Array.isArray(data)
    ? cards
    : Object.assign({}, data, { cards: cards });
  await fsp.writeFile(outPath, JSON.stringify(payload, null, 2), "utf8");

  const secs = ((Date.now() - started) / 1000).toFixed(1);
  console.log("");
  console.log("完成：" + secs + " 秒");
  console.log("  远程封面总数 " + result.total);
  console.log("  新下载 " + result.done + " 张（" + kb(result.bytes) + "）");
  console.log("  已有复用 " + result.skipped + " 张");
  console.log("  失败 " + result.failed.length + " 张");
  console.log("输出：" + outPath);

  if (result.failed.length) {
    const byKind = {};
    result.failed.forEach((f) => {
      byKind[f.kind] = (byKind[f.kind] || 0) + 1;
    });
    Object.keys(byKind).forEach((k) => {
      const label = {
        expired: "链接过期，需要在抖音里重新采集",
        gone: "封面已被删除",
        transient: "网络问题，重跑即可",
        notimage: "拿到的不是正常封面图",
      }[k] || k;
      console.log("    " + k + "（" + label + "）：" + byKind[k] + " 张");
    });
    const failPath = outPath.replace(/\.json$/i, "") + ".failed.json";
    await fsp.writeFile(failPath, JSON.stringify(result.failed, null, 2), "utf8");
    console.log("失败清单：" + failPath + "（修好后重跑同一条命令会自动重试）");
  }
}

main().catch((err) => {
  console.error(err && err.stack ? err.stack : err);
  process.exit(1);
});
