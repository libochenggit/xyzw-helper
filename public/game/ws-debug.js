/**
 * WebSocket / HTTP 诊断钩子（默认完全不生效，不设开关时只读一次开关就返回）
 *
 * 开启（只需在 /multi-game 或 /game 页面的控制台执行一次）：
 *   localStorage.setItem('xyzw:wsdebug', '1')
 * 之后所有账号窗口（含批量多开、重新加载）都会自动录制，活动期间无需任何操作。
 *
 * 活动结束后一次性导出（在同一个页面的控制台执行）：
 *   copy(__wsExportAll())
 * 清空：
 *   __wsClearAll()
 *
 * 关闭录制：
 *   localStorage.removeItem('xyzw:wsdebug')
 *
 * 说明：批量多开时每个账号的 localStorage 被 multi-game:<scope>: 前缀隔离，
 * 因此开关读取与数据落地都统一走顶层窗口的 localStorage（同源可访问），
 * 这样只需设置一次、导出一次，就能覆盖全部账号。
 * 注意：导出内容含 roleToken 等敏感信息，外发前请自行打码。
 */
(function () {
  var TOP = window.top || window;
  var FLAG = "xyzw:wsdebug";
  var LOG_PREFIX = "xyzw:wslog:";

  function enabled() {
    try {
      if (TOP.localStorage && TOP.localStorage.getItem(FLAG) === "1") return true;
    } catch (e) {
      /* 跨域或被禁用时忽略 */
    }
    try {
      if (localStorage.getItem(FLAG) === "1") return true;
    } catch (e) {
      /* ignore */
    }
    return false;
  }

  if (!enabled()) return;

  var MAX_ITEMS = 250;
  var MAX_LEN = 300;
  var FLUSH_EVERY = 20;

  function accountLabel() {
    var re = /[?&]bin_id=([^&]+)/;
    var hit = re.exec(window.location.search);
    if (!hit && window.parent && window.parent !== window) {
      try {
        hit = re.exec(window.parent.location.search);
      } catch (e) {
        /* ignore */
      }
    }
    return hit ? decodeURIComponent(hit[1]) : "single";
  }

  var label = accountLabel();
  var storeKey = LOG_PREFIX + label;
  var log = [];
  var pending = 0;

  function flush() {
    try {
      TOP.localStorage.setItem(storeKey, JSON.stringify(log));
    } catch (e) {
      /* 配额超限时丢弃最旧的一半再试一次 */
      try {
        log = log.slice(-Math.floor(MAX_ITEMS / 2));
        TOP.localStorage.setItem(storeKey, JSON.stringify(log));
      } catch (e2) {
        /* ignore */
      }
    }
    pending = 0;
  }

  function push(dir, data) {
    try {
      var text;
      if (typeof data === "string") {
        text = data;
      } else if (data && typeof data.byteLength === "number") {
        text = new TextDecoder().decode(new Uint8Array(data));
      } else {
        text = String(data);
      }
      if (text.length > MAX_LEN) text = text.slice(0, MAX_LEN) + "…";
      if (log.length >= MAX_ITEMS) log.shift();
      log.push({ t: Date.now(), dir: dir, data: text });
      if (++pending >= FLUSH_EVERY) flush();
    } catch (err) {
      /* 任何异常都不能影响游戏 */
    }
  }

  var NativeWS = window.WebSocket;

  function WrappedWS(url, protocols) {
    var ws = protocols ? new NativeWS(url, protocols) : new NativeWS(url);
    push("> open", url);
    var nativeSend = ws.send;

    ws.send = function (payload) {
      push("> out", payload);
      return nativeSend.apply(ws, arguments);
    };

    ws.addEventListener("message", function (evt) {
      push("< in", evt.data);
    });
    ws.addEventListener("close", function (evt) {
      push("< close", "code=" + evt.code + " reason=" + (evt.reason || ""));
    });
    ws.addEventListener("error", function () {
      push("< error", "socket error");
    });

    return ws;
  }

  WrappedWS.prototype = NativeWS.prototype;
  ["CONNECTING", "OPEN", "CLOSING", "CLOSED"].forEach(function (k, i) {
    WrappedWS[k] = i;
  });
  window.WebSocket = WrappedWS;

  var nativeFetch = window.fetch;
  if (typeof nativeFetch === "function") {
    window.fetch = function () {
      var args = arguments;
      var url = String(args[0] && args[0].url ? args[0].url : args[0]);
      return nativeFetch.apply(this, args).then(function (res) {
        if (!res.ok) push("! http " + res.status, url);
        return res;
      });
    };
  }

  window.addEventListener("pagehide", flush);

  window.__wsdump = function () {
    return JSON.stringify(log);
  };

  // 顶层统一导出/清空，覆盖所有账号
  TOP.__wsExportAll = function () {
    flush();
    var result = {};
    try {
      var ls = TOP.localStorage;
      for (var i = 0; i < ls.length; i++) {
        var k = ls.key(i);
        if (k && k.indexOf(LOG_PREFIX) === 0) {
          try {
            result[k.slice(LOG_PREFIX.length)] = JSON.parse(ls.getItem(k));
          } catch (e) {
            /* ignore */
          }
        }
      }
    } catch (e) {
      /* ignore */
    }
    return JSON.stringify(result);
  };

  TOP.__wsClearAll = function () {
    try {
      var ls = TOP.localStorage;
      var keys = [];
      for (var i = 0; i < ls.length; i++) {
        var k = ls.key(i);
        if (k && k.indexOf(LOG_PREFIX) === 0) keys.push(k);
      }
      keys.forEach(function (k) {
        ls.removeItem(k);
      });
    } catch (e) {
      /* ignore */
    }
    return "cleared";
  };

  console.info("[ws-debug] 已启用，账号=" + label + "，活动结束后执行 __wsExportAll() 导出");
})();
