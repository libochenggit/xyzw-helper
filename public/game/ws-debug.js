/**
 * WebSocket 异常快照钩子（默认关闭；开启后可长期保留，日常几乎零开销）
 *
 * 开启（在 /multi-game 或 /game 页面控制台执行一次，长期有效）：
 *   localStorage.setItem('xyzw:wsdebug', '1')
 * 关闭：
 *   localStorage.removeItem('xyzw:wsdebug')
 * 导出（活动里出现异常后随时可用）：
 *   copy(__wsExportAll())
 * 清空：
 *   __wsClearAll()
 *
 * 工作方式：
 *   平时只在内存里保留最近 30 帧，不做任何落盘、不做定时器；
 *   仅当收到可疑响应（数据异常/错误码/失败/拒绝等）或连接断开、HTTP 非 2xx 时，
 *   才把此前 30 帧 + 之后 5 秒内的帧固化成一条快照写入顶层 localStorage。
 *   因此可以一直开着，不会因为长时间运行顶掉早期数据，也不会持续占用 CPU。
 *
 * 说明：批量多开时各账号 localStorage 被 multi-game:<scope>: 前缀隔离，
 * 开关读取与数据落地统一走顶层窗口的 localStorage（同源可访问），
 * 一次设置、一次导出即可覆盖全部账号。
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

  var RECENT = 30; // 常驻内存的最近帧数
  var MAX_LEN = 240; // 单帧保留字符数
  var WINDOW_MS = 5000; // 命中可疑后继续抓取的时长
  var MAX_SNAPS = 40; // 单账号最多保留的快照条数
  var MAX_FRAMES = 200; // 单条快照最多帧数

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

  var recent = [];
  var snaps = [];
  var capturing = null;
  var captureTimer = 0;

  function toFrame(dir, data) {
    var text;
    var isBin = false;
    var size = 0;
    try {
      if (typeof data === "string") {
        text = data;
      } else if (data && typeof data.byteLength === "number") {
        size = data.byteLength;
        text = new TextDecoder().decode(new Uint8Array(data));
        isBin = true;
      } else {
        text = String(data);
      }
    } catch (e) {
      text = "[unreadable]";
      isBin = true;
    }
    if (text.length > MAX_LEN) text = text.slice(0, MAX_LEN) + "…";
    var frame = { t: Date.now(), dir: dir, d: text };
    if (isBin) frame.bin = size;
    return frame;
  }

  function suspicious(text) {
    return /客户端数据异常|数据异常|官方最新|请使用官方|失败|拒绝|限制|800080|L4203|操作过快|频繁|"code"\s*:\s*-?[1-9]\d*/.test(
      text,
    );
  }

  function persist() {
    try {
      TOP.localStorage.setItem(storeKey, JSON.stringify(snaps));
    } catch (e) {
      try {
        snaps = snaps.slice(-Math.floor(MAX_SNAPS / 2));
        TOP.localStorage.setItem(storeKey, JSON.stringify(snaps));
      } catch (e2) {
        /* 配额仍不足时放弃本次落盘，不影响游戏 */
      }
    }
  }

  function finishCapture() {
    if (!capturing) return;
    var snap = capturing;
    capturing = null;
    if (captureTimer) {
      clearTimeout(captureTimer);
      captureTimer = 0;
    }
    snaps.push({ t: snap.t, reason: snap.reason, frames: snap.frames });
    if (snaps.length > MAX_SNAPS) snaps.shift();
    persist();
  }

  function startCapture(reason) {
    if (capturing) {
      capturing.reason = capturing.reason + " | " + reason;
      capturing.until = Date.now() + WINDOW_MS;
      return;
    }
    capturing = {
      t: Date.now(),
      reason: reason,
      until: Date.now() + WINDOW_MS,
      frames: recent.slice(),
    };
    captureTimer = setTimeout(finishCapture, WINDOW_MS + 100);
  }

  function snapshotNow(reason) {
    if (capturing) {
      finishCapture();
    }
    snaps.push({ t: Date.now(), reason: reason, frames: recent.slice() });
    if (snaps.length > MAX_SNAPS) snaps.shift();
    persist();
  }

  function onFrame(dir, data) {
    try {
      var frame = toFrame(dir, data);
      if (recent.length >= RECENT) recent.shift();
      recent.push(frame);

      if (capturing) {
        capturing.frames.push(frame);
        if (capturing.frames.length >= MAX_FRAMES) {
          finishCapture();
        } else if (Date.now() > capturing.until) {
          finishCapture();
        }
        return;
      }

      if (dir.charAt(0) !== ">" && suspicious(frame.d)) {
        startCapture("命中可疑响应：" + frame.d.slice(0, 60));
      }
    } catch (e) {
      /* 任何异常都不能影响游戏 */
    }
  }

  var NativeWS = window.WebSocket;

  function WrappedWS(url, protocols) {
    var ws = protocols ? new NativeWS(url, protocols) : new NativeWS(url);
    onFrame("> open", url);
    var nativeSend = ws.send;

    ws.send = function (payload) {
      onFrame("> out", payload);
      return nativeSend.apply(ws, arguments);
    };

    ws.addEventListener("message", function (evt) {
      onFrame("< in", evt.data);
    });
    ws.addEventListener("close", function (evt) {
      onFrame("< close", "code=" + evt.code + " reason=" + (evt.reason || ""));
      snapshotNow("连接断开 code=" + evt.code);
    });
    ws.addEventListener("error", function () {
      onFrame("< error", "socket error");
      snapshotNow("socket error");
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
        if (!res.ok) {
          onFrame("! http " + res.status, url);
          snapshotNow("HTTP " + res.status + " " + url.slice(0, 120));
        }
        return res;
      });
    };
  }

  window.addEventListener("pagehide", function () {
    if (capturing) finishCapture();
  });

  window.__wsdump = function () {
    return JSON.stringify({ label: label, recent: recent, snaps: snaps });
  };

  // 顶层统一导出/清空，覆盖所有账号（只导出已固化的快照，避免把内存垃圾带出）
  TOP.__wsExportAll = function () {
    if (capturing) finishCapture();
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

  console.info(
    "[ws-debug] 异常快照已启用，账号=" +
      label +
      "（平时零落盘，命中异常才固化；导出 __wsExportAll()）",
  );
})();
