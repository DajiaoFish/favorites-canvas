/* build.js — 把 index.html + styles.css + 四个 js 内联成单文件 HTML
   用法：node build.js  →  产出「收藏夹灵感画布.html」，双击即可打开
   如果存在 seed/board.json，会把它作为首屏画板一起塞进去；
   加 --inline-covers 还会把封面图转成 base64，单文件断网也能看到图。 */
const fs = require("fs");
const path = require("path");

const root = __dirname;
const OUT = "\u6536\u85cf\u5939\u7075\u611f\u753b\u5e03.html";
const INLINE_COVERS = process.argv.indexOf("--inline-covers") !== -1;

let html = fs.readFileSync(path.join(root, "index.html"), "utf8");

html = html.replace(/<link rel="stylesheet" href="styles\.css(?:\?[^"]*)?">/, function () {
  let css = fs.readFileSync(path.join(root, "styles.css"), "utf8");
  /* 手绘描边素材内联成 data URI，保证单文件脱离目录也能显示 */
  css = css.replace(/url\(assets\/([^)]+)\)/g, function (m, rel) {
    const file = path.join(root, "assets", rel.trim());
    const b64 = fs.readFileSync(file).toString("base64");
    return "url(data:image/png;base64," + b64 + ")";
  });
  return "<style>\n" + css + "\n</style>";
});

["js/store.js", "js/motion.js", "js/covers.js", "js/render.js", "js/app.js"].forEach(function (file) {
  const tag = new RegExp(
    '<script src="' + file.replace(/[./]/g, "\\$&") + '(?:\\?[^"]*)?"></script>'
  );
  const code = fs.readFileSync(path.join(root, file), "utf8");
  html = html.replace(tag, function () {
    return "<script>\n" + code + "\n</script>";
  });
});

/* 内置贴图也内联成 data URI，单文件脱离 assets 目录照样能显示 */
html = html.replace(/assets\/stickers\/([\w.-]+\.png)/g, function (m, name) {
  const file = path.join(root, "assets", "stickers", name);
  if (!fs.existsSync(file)) return m;
  return "data:image/png;base64," + fs.readFileSync(file).toString("base64");
});

/* 有种子画板就一起打包：评委第一次打开就能看到真实收藏 */
const seedPath = path.join(root, "seed", "board.json");
if (fs.existsSync(seedPath)) {
  const seed = JSON.parse(fs.readFileSync(seedPath, "utf8").replace(/^\uFEFF/, ""));
  let inlined = 0;
  (seed.cards || []).forEach(function (c) {
    if (!INLINE_COVERS) return;
    const cover = String(c.cover || "");
    if (!cover || /^(https?:|data:)/i.test(cover)) return;
    const file = path.join(root, cover);
    if (!fs.existsSync(file)) return;
    const mime = /\.png$/i.test(file) ? "image/png" : "image/webp";
    c.cover = "data:" + mime + ";base64," + fs.readFileSync(file).toString("base64");
    inlined += 1;
  });
  const payload = JSON.stringify(seed).replace(/</g, "\\u003c");
  html = html.replace(
    "<script>\n/* store.js",
    '<script>window.FCSeed = ' + payload + ';</script>\n<script>\n/* store.js'
  );
  console.log(
    "seed: " + (seed.cards || []).length + " 张卡片" +
      (INLINE_COVERS ? "，内嵌封面 " + inlined + " 张" : "")
  );
}

fs.writeFileSync(path.join(root, OUT), html, "utf8");
console.log("built " + OUT + "  " + Math.round(html.length / 1024) + " KB");
