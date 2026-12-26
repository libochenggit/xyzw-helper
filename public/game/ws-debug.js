/**
 * WebSocket / HTTP 诊断钩子（默认完全不生效）
 *
 * 开启：控制台执行 localStorage.setItem('xyzw:wsdebug', '1') 然后重新加载
 * 关闭：localStorage.removeItem('xyzw:wsdebug')
 * 导出：在游戏页控制台执行 __wsdump() 可拿到 JSON 字符串
 *
 * 用途：抓取与服务端之间的真实收发帧，用于排查服务端下发的错误提示。
 * 注意：导出内容含 roleToken 等敏感信息，外发前请自行打码。
 */
(function () {
  try {
    if (localStorage.getItem("xyzw:wsdebug") !== "1") return;
  } catch (e) {
    return;
  }

  var MAX = 800;
  var MAX_LEN = 800;
  var log = [];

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
      if (log.length >= MAX) log.shift();
      log.push({ t: Date.now(), dir: dir, data: text });
    } catch (err) {
      /* 忽略序列化异常，避免影响游戏 */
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

  window.__wsdump = function () {
    return JSON.stringify(log);
  };

  console.info(
    "[ws-debug] 已启用，共记录 " + log.length + " 条；执行 __wsdump() 导出",
  );
})();
