/* popup.js — 队列状态 + 采集诊断 */
(function () {
  "use strict";

  var totalEl = document.getElementById("total");
  var recentEl = document.getElementById("recent");
  var dPageEl = document.getElementById("dpage");
  var dBatchEl = document.getElementById("dbatch");
  var dPathsEl = document.getElementById("dpaths");
  var pauseEl = document.getElementById("pause");
  var stateEl = document.getElementById("state");
  var svcEl = document.getElementById("svc");
  var svcHintEl = document.getElementById("svchint");
  var bridgeEl = document.getElementById("bridge");
  var pushAllEl = document.getElementById("pushAll");
  var paused = false;

  function renderPause() {
    pauseEl.textContent = paused ? "继续采集" : "暂停采集";
    pauseEl.classList.toggle("on", paused);
    stateEl.textContent = paused ? "已暂停 · 不再截获" : "采集中 · 截获到就入队";
    stateEl.classList.toggle("off", paused);
  }

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }

  function renderDiag(d) {
    if (!d) {
      dPageEl.textContent = "还没收到上报";
      dBatchEl.textContent = "—";
      dPathsEl.innerHTML = "<em>打开抖音主页后这里会显示诊断</em>";
      return;
    }
    var href = d.href || "";
    dPageEl.textContent = href.replace(/^https?:\/\/[^/]+/, "") || href || "—";
    dPageEl.title = href;

    var fresh = d.at ? Math.round((Date.now() - d.at) / 1000) : -1;
    var tail = fresh >= 0 ? " · " + fresh + "s 前" : "";
    dBatchEl.textContent = paused
      ? "已暂停 · " + (d.batches || 0) + " 批 / " + (d.hits || 0) + " 条"
      : (d.batches || 0) + " 批 / " + (d.hits || 0) + " 条" + tail;

    var paths = d.paths || [];
    if (!paths.length) {
      dPathsEl.innerHTML = "<em>没看到 /aweme/v1/ 请求，钩子可能没跑</em>";
    } else {
      dPathsEl.innerHTML = paths
        .slice(0, 8)
        .map(function (p) {
          return esc(p);
        })
        .join("<br>");
    }
  }

  function render(res) {
    var n = (res && res.total) || 0;
    totalEl.textContent = n;
    paused = !!(res && res.paused);
    renderPause();
    renderDiag(res && res.diag);

    /* 画布页有没有注入：内容脚本每 3 秒会来报一次到 */
    var br = res && res.bridge;
    if (!br || !br.at) {
      bridgeEl.textContent = "没注入过（页面没打开或没权限）";
      bridgeEl.style.color = "#C0392B";
    } else {
      var age = Math.round((Date.now() - br.at) / 1000);
      bridgeEl.textContent = age < 90 ? "已注入 · " + age + "s 前" : "上次注入 " + Math.round(age / 60) + " 分钟前";
      bridgeEl.style.color = age < 90 ? "#089A50" : "#A5A49B";
    }

    var list = (res && res.recent) || [];
    if (!list.length) {
      recentEl.innerHTML = '<li class="empty">还没有采到东西</li>';
      return;
    }
    recentEl.innerHTML = list
      .map(function (it) {
        return "<li>" + esc(it.title || it.url || it.id) + "</li>";
      })
      .join("");
  }

  function refresh() {
    chrome.runtime.sendMessage({ type: "fc:stat" }, function (res) {
      if (chrome.runtime.lastError) return;
      render(res);
    });
  }

  /* 桌面端到底连没连上：问一下本地端口，别猜 */
  function refreshSvc() {
    chrome.runtime.sendMessage({ type: "fc:svc-stat" }, function (res) {
      if (chrome.runtime.lastError || !res) {
        svcEl.textContent = "查不到状态";
        svcEl.className = "down";
        return;
      }
      if (res.up) {
        svcEl.textContent = "已连接 · 127.0.0.1:" + res.port;
        svcEl.className = "up";
      } else {
        svcEl.textContent = "没连上（桌面版没开？）";
        svcEl.className = "down";
      }
    });
  }

  pushAllEl.addEventListener("click", function () {
    pushAllEl.disabled = true;
    svcHintEl.textContent = "推送中…";
    chrome.runtime.sendMessage({ type: "fc:svc-push-all" }, function (res) {
      pushAllEl.disabled = false;
      if (chrome.runtime.lastError || !res) {
        svcHintEl.textContent = "推送失败";
        return;
      }
      svcHintEl.textContent = res.ok
        ? "已推送 " + res.total + " 条"
        : "桌面版没开，先启动桌面版";
      refreshSvc();
    });
  });

  document.getElementById("clear").addEventListener("click", function () {
    chrome.runtime.sendMessage({ type: "fc:clear" }, function () {
      refresh();
    });
  });

  pauseEl.addEventListener("click", function () {
    paused = !paused;
    renderPause();
    chrome.runtime.sendMessage({ type: "fc:pause", paused: paused }, function () {
      refresh();
    });
  });

  renderPause();

  refresh();
  refreshSvc();
  setInterval(refresh, 1200);
  setInterval(refreshSvc, 3000);
})();
