/* motion.js — 按压反馈与界面转场引擎
   规范来源：djf-uidx-motion-spec/1.1
   独占 transform 属性；皮肤层不得声明 transition: transform */
(function () {
  "use strict";

  /* ── 时长档位 ─────────────────────────────────────── */
  const DUR = {
    instant: 90,
    fast: 160,
    base: 240,
    slow: 360,
    emph: 480,
    release: 320,
    expand: 260,
    theme: 400,
  };

  /* ── 曲线：与 CSS cubic-bezier 参数一一对应 ───────── */
  function cubicBezier(x1, y1, x2, y2) {
    const A = (a, b) => 1 - 3 * b + 3 * a;
    const B = (a, b) => 3 * b - 6 * a;
    const C = (a) => 3 * a;
    const calc = (t, a, b) => ((A(a, b) * t + B(a, b)) * t + C(a)) * t;
    const slope = (t, a, b) => 3 * A(a, b) * t * t + 2 * B(a, b) * t + C(a);
    return function (x) {
      if (x <= 0) return 0;
      if (x >= 1) return 1;
      let t = x;
      for (let i = 0; i < 8; i++) {
        const dx = calc(t, x1, x2) - x;
        const d = slope(t, x1, x2);
        if (Math.abs(dx) < 1e-5) break;
        if (Math.abs(d) < 1e-6) break;
        t -= dx / d;
      }
      t = Math.min(1, Math.max(0, t));
      return calc(t, y1, y2);
    };
  }

  const EASE = {
    outFluent: cubicBezier(0.16, 1.0, 0.3, 1.0),
    inOutFluent: cubicBezier(0.65, 0.0, 0.35, 1.0),
    outBack: cubicBezier(0.34, 1.56, 0.64, 1.0),
    inCar: cubicBezier(0.3, 1.4, 0.4, 1.0),
    inFluent: cubicBezier(0.7, 0.0, 0.84, 0.0),
  };

  const CSS_EASE = {
    outFluent: "cubic-bezier(0.16,1,0.3,1)",
    inOutFluent: "cubic-bezier(0.65,0,0.35,1)",
    outBack: "cubic-bezier(0.34,1.56,0.64,1)",
  };

  /* ── 按压档位 ─────────────────────────────────────── */
  const PRESS = { standard: 0.96, compact: 0.92 };
  const records = new WeakMap();

  /* 读取当前真实缩放：动画中取每帧记录值，否则解析计算样式 */
  function readScale(el) {
    const rec = records.get(el);
    if (rec && rec.raf) return rec.value;
    const t = getComputedStyle(el).transform;
    if (!t || t === "none") return 1;
    const m = t.match(/matrix\(([^)]+)\)/);
    if (m) {
      const v = parseFloat(m[1].split(",")[0]);
      return isNaN(v) ? 1 : v;
    }
    return 1;
  }

  /* 从当前实际值续接，不从上次目标值重启 */
  function animateScale(el, to, duration, easeName) {
    let rec = records.get(el);
    if (!rec) {
      rec = { value: 1, raf: 0 };
      records.set(el, rec);
    }
    if (rec.raf) cancelAnimationFrame(rec.raf);

    const from = readScale(el);
    const ease = EASE[easeName] || EASE.outFluent;
    const t0 = performance.now();

    const step = (now) => {
      const p = duration <= 0 ? 1 : Math.min(1, (now - t0) / duration);
      rec.value = from + (to - from) * ease(p);
      el.style.transform = "scale(" + rec.value.toFixed(4) + ")";
      if (p < 1) {
        rec.raf = requestAnimationFrame(step);
      } else {
        rec.value = to;
        rec.raf = 0;
        el.style.transform = Math.abs(to - 1) < 1e-4 ? "" : "scale(" + to + ")";
      }
    };
    rec.raf = requestAnimationFrame(step);
  }

  function pressDown(el) {
    const tier = el.dataset.press === "compact" ? "compact" : "standard";
    animateScale(el, PRESS[tier], DUR.instant, "outFluent");
    if (el.hasAttribute("data-press-mask")) el.classList.add("is-pressed");
  }

  function pressRelease(el) {
    animateScale(el, 1, DUR.release, "outBack");
    if (el.hasAttribute("data-press-mask")) el.classList.remove("is-pressed");
  }

  /* ── 指针事件 ─────────────────────────────────────── */
  let current = null;

  document.addEventListener(
    "pointerdown",
    (e) => {
      const el = e.target.closest && e.target.closest("[data-press]");
      if (!el) return;
      if (e.pointerType === "mouse" && e.button !== 0) return;
      if (el.disabled) return;
      if (current && current.el !== el) pressRelease(current.el);
      current = { el, x: e.clientX, y: e.clientY, cancelled: false };
      pressDown(el);
    },
    true
  );

  document.addEventListener(
    "pointermove",
    (e) => {
      if (!current || current.cancelled) return;
      const dx = e.clientX - current.x;
      const dy = e.clientY - current.y;
      if (Math.sqrt(dx * dx + dy * dy) > 8) {
        current.cancelled = true;
        pressRelease(current.el);
      }
    },
    true
  );

  function finishPress() {
    if (!current) return;
    if (!current.cancelled) pressRelease(current.el);
    current = null;
  }

  document.addEventListener("pointerup", finishPress, true);
  document.addEventListener("pointercancel", finishPress, true);

  /* ── 错峰进场：列表行与卡片 ───────────────────────── */
  function stagger(root, selector, opts) {
    if (!root) return;
    const gap = (opts && opts.gap) || 32;
    const base = (opts && opts.base) || 40;
    const max = (opts && opts.max) || 24;
    const items = Array.from(root.querySelectorAll(selector));
    items.forEach((el, i) => {
      if (i > max) return;
      const delay = base + i * gap;
      const anim = el.animate(
        [
          { transform: "translateY(10px)" },
          { transform: "translateY(0)" },
        ],
        {
          duration: DUR.base,
          delay,
          easing: CSS_EASE.outFluent,
          fill: "backwards",
        }
      );
      // 兜底：个别环境（后台标签、无头浏览器）动画不推进时，别让元素永久停在透明态
      setTimeout(() => {
        if (anim.playState !== "finished") anim.cancel();
        el.style.opacity = "";
        el.style.transform = "";
      }, delay + DUR.base + 160);
    });
  }

  /* ── 逐字浮现 ─────────────────────────────────────── */
  function textAppear(el, opts) {
    if (!el) return;
    const gap = (opts && opts.gap) || 28;
    const duration = (opts && opts.duration) || 260;
    const text = el.textContent || "";
    if (!text) return;
    el.textContent = "";
    const frag = document.createDocumentFragment();
    Array.from(text).forEach((ch, i) => {
      const span = document.createElement("span");
      span.textContent = ch;
      span.style.display = "inline-block";
      frag.appendChild(span);
      span.animate(
        [
          { opacity: 0, transform: "translateY(6px)" },
          { opacity: 1, transform: "translateY(0)" },
        ],
        {
          duration,
          delay: i * gap,
          easing: CSS_EASE.outFluent,
          fill: "forwards",
        }
      );
    });
    el.appendChild(frag);
  }

  /* ── 页面转场：新页只位移不淡入 ───────────────────── */
  function pageEnter(el, dir) {
    if (!el) return;
    const d = dir < 0 ? -1 : 1;
    el.animate(
      [{ transform: "translateX(" + 26 * d + "px)" }, { transform: "translateX(0)" }],
      { duration: DUR.slow, easing: CSS_EASE.outFluent }
    );
  }

  function pageExit(el, dir) {
    if (!el) return;
    const d = dir < 0 ? -1 : 1;
    el.animate(
      [{ transform: "translateX(0)" }, { transform: "translateX(" + -8 * d + "px)" }],
      { duration: DUR.base, easing: CSS_EASE.outFluent }
    );
  }

  /* ── 主题换色（预留）─────────────────────────────── */
  function themeTransition(fn) {
    if (typeof fn === "function") fn();
    document.documentElement.style.setProperty("--theme-transition", DUR.theme + "ms");
  }

  window.Motion = {
    DUR,
    EASE,
    CSS_EASE,
    PRESS,
    SPRING: { stiffness: 340, damping: 30 },
    readScale,
    pressDown,
    pressRelease,
    stagger,
    textAppear,
    pageEnter,
    pageExit,
    themeTransition,
  };
})();
