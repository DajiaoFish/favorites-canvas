/* douyin-main.js — 主世界钩子（world: MAIN, document_start）
   只做一件事：页面自己拿到的列表响应，克隆一份转给隔离世界。
   采集范围：只在自己的主页（/user/self）里，首页、推荐流、别人的主页一律不碰。
   对应条款：C-1 / C-4 / C-5 / C-6 / D-01 / D-02 / D-03 / D-10 / D-11 / D-12 */
(function () {
  "use strict";
  if (window.__FC_MAIN__) return;
  window.__FC_MAIN__ = 1;

  var BATCH = "__fc_batch__";

  /* §4.1 接口白名单：以 URL 子串包含判定，不对命名做推断 */
  var WATCH = ["/aweme/v1/web/aweme/favorite", "/aweme/v1/web/aweme/collection"];

  /* 自己主页上出现的其他非列表接口，明确排除，避免把推荐流当收藏 */
  var BLOCK = ["/tab/feed", "/recommend", "/search", "/comment"];

  var logged = {};

  function inWatch(u) {
    if (!u) return false;
    for (var i = 0; i < WATCH.length; i++) {
      if (u.indexOf(WATCH[i]) !== -1) return true;
    }
    return false;
  }

  /* 只在自己的主页采（喜欢 / 收藏 / 收藏夹都在这个页里） */
  function ownProfile() {
    var p = location.pathname || "";
    return p === "/user/self" || p.indexOf("/user/self/") === 0;
  }

  function blocked(u) {
    for (var i = 0; i < BLOCK.length; i++) {
      if (u.indexOf(BLOCK[i]) !== -1) return true;
    }
    return false;
  }

  /* 值不值得克隆解析：白名单路径，或自己主页上的其他 /aweme/v1/ 接口 */
  function candidate(u) {
    if (!u || u.indexOf("/aweme/v1/") === -1) return false;
    if (inWatch(u)) return true;
    return ownProfile() && !blocked(u);
  }

  /* 包里真的有列表才算（收藏夹这类没写进白名单的接口靠这条兜住） */
  function hasList(j) {
    if (!j || typeof j !== "object") return false;
    if (Array.isArray(j.aweme_list) && j.aweme_list.length) return true;
    if (j.data && Array.isArray(j.data.aweme_list) && j.data.aweme_list.length) return true;
    return false;
  }

  function accept(u, j) {
    return hasList(j) && (inWatch(u) || (ownProfile() && !blocked(u)));
  }

  function listLen(j) {
    if (Array.isArray(j.aweme_list)) return j.aweme_list.length;
    if (j.data && Array.isArray(j.data.aweme_list)) return j.data.aweme_list.length;
    return 0;
  }

  /* §4.1 实现提示：把真实出现过的 /aweme/v1/ 路径打一遍，用来校准白名单 */
  function notePath(u) {
    try {
      if (!u || u.indexOf("/aweme/v1/") === -1) return;
      var p = String(u).split("?")[0];
      if (logged[p]) return;
      logged[p] = 1;
      console.log("[FC] /aweme/v1/ " + p);
      window.postMessage({ __fc: 1, type: "__fc_path__", url: p }, location.origin);
    } catch (e) {
      /* 只读日志，失败无所谓 */
    }
  }

  /* D-12：只投纯数据，外层 try/catch 兜住克隆失败 */
  function relay(url, data) {
    try {
      window.postMessage({ __fc: 1, type: BATCH, url: url, data: data }, location.origin);
    } catch (e) {
      /* 结构异常就丢这一批，不影响页面 */
    }
  }

  /* D-10：入参可能是 string，也可能是 Request */
  function urlOf(a0) {
    if (typeof a0 === "string") return a0;
    if (a0 && typeof a0.url === "string") return a0.url;
    return "";
  }

  /* fetch：先调用原函数，再对克隆体解析（D-03：原样返回它的 Promise） */
  var origFetch = window.fetch;
  if (typeof origFetch === "function") {
    window.fetch = function () {
      var args = arguments;
      var p = origFetch.apply(this, args);
      try {
        var u = urlOf(args[0]);
        notePath(u);
        if (candidate(u)) {
          p.then(function (res) {
            try {
              res.clone().json().then(function (j) {
                if (accept(u, j)) {
                  console.log("[FC] 命中 " + String(u).split("?")[0] + " · " + listLen(j));
                  relay(u, j);
                }
              }).catch(function () {});
            } catch (e) {
              /* 克隆失败只影响本批 */
            }
          }).catch(function () {});
        }
      } catch (e) {
        /* 旁路出错不能影响页面 */
      }
      return p;
    };
  }

  /* XHR：只新增 load 监听，不替换 response / responseText（C-4 / D-11） */
  var origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function () {
    var xhr = this;
    xhr.addEventListener("load", function () {
      try {
        var u = xhr.responseURL || "";
        notePath(u);
        if (!candidate(u)) return;
        var t = xhr.responseType;
        if (t && t !== "text" && t !== "json") return;
        var raw = t === "json" ? xhr.response : xhr.responseText;
        if (!raw) return;
        var j = typeof raw === "string" ? JSON.parse(raw) : raw;
        if (!accept(u, j)) return;
        console.log("[FC] 命中 " + String(u).split("?")[0] + " · " + listLen(j));
        relay(u, j);
      } catch (e) {
        /* 非 JSON 或结构异常，跳过 */
      }
    });
    return origSend.apply(this, arguments);
  };
})();
