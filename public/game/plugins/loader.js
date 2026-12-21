/**
 * 游戏内辅助脚本加载器
 *
 * 等游戏模块系统（window.__require）就绪后，按开关加载 plugins/ 下的脚本，
 * 并在左下角提供「🧩 脚本」面板用于开关。开关存在 localStorage 中；
 * 批量游戏窗口的 localStorage 按账号隔离，所以每个账号可以单独开关。
 * 改动开关后需刷新游戏窗口才生效（已运行的脚本无法安全卸载）。
 */
(function () {
  "use strict";

  if (window.__XYZW_GAME_PLUGINS__) return;

  const STORAGE_KEY = "xyzw:game-plugins:v1";
  const BASE = (() => {
    const current = document.currentScript?.src;
    return current ? current.replace(/[^/]*$/, "") : "plugins/";
  })();

  const PLUGINS = [
    {
      id: "block-login-popup",
      file: "block-login-popup.js",
      name: "屏蔽登录弹窗",
      desc: "进游戏后自动关闭首次登录弹窗和限时礼包弹窗",
      defaultOn: true,
    },
    {
      id: "wending-jiuzhou",
      file: "wending-jiuzhou.js",
      name: "问鼎九州小助手",
      desc: "自动加入问鼎九州报名房间（面板里勾选星级后点“启动”）",
      defaultOn: true,
    },
    {
      id: "yanchang-saturday",
      file: "yanchang-saturday.js",
      name: "盐场助手（周六刨地）",
      desc: "周六 19:55–21:00 自动进盐场、布阵、组队、行军、刨地",
      defaultOn: true,
    },
    {
      id: "auto-peach",
      file: "auto-peach.js",
      name: "自动蟠桃",
      desc: "蟠桃园自动进场、上车护车、寻敌、拾取道具、布阵复活",
      defaultOn: true,
    },
    {
      id: "ten-palace-speed",
      file: "ten-palace-speed.js",
      name: "十殿加速",
      desc: "十殿试炼战斗加速（默认 100 倍），右下角按钮可调倍速和 UI 全局加速",
      defaultOn: true,
    },
    {
      id: "battle-overlay",
      file: "battle-overlay.js",
      name: "战斗透视（锁头）",
      desc: "战斗中在武将身上标出骨骼、节点和头板，右上角面板可开关各项",
      defaultOn: false,
    },
  ];

  // 有的脚本（混淆器的“禁用控制台”选项）会把 console.* 换成空函数，加载后恢复，
  // 以免整个游戏页的日志都消失。
  const CONSOLE_METHODS = [
    "log",
    "info",
    "warn",
    "error",
    "debug",
    "exception",
    "table",
    "trace",
  ];
  const snapshotConsole = () => {
    const saved = {};
    for (const name of CONSOLE_METHODS) saved[name] = console[name];
    return saved;
  };
  const restoreConsole = (saved) => {
    for (const name of CONSOLE_METHODS) {
      if (saved[name] && console[name] !== saved[name]) {
        try {
          console[name] = saved[name];
        } catch {
          /* ignore */
        }
      }
    }
  };

  const readConfig = () => {
    let saved = {};
    try {
      saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}") || {};
    } catch {
      saved = {};
    }
    const config = {};
    for (const plugin of PLUGINS) {
      config[plugin.id] =
        typeof saved[plugin.id] === "boolean" ? saved[plugin.id] : plugin.defaultOn;
    }
    return config;
  };

  const writeConfig = (config) => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
    } catch {
      /* 存储不可用时仅本次生效 */
    }
  };

  const state = {
    config: readConfig(),
    loaded: {},
  };

  const loadScript = (src) =>
    new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = src;
      script.charset = "utf-8";
      script.onload = resolve;
      script.onerror = () => reject(new Error(`加载失败: ${src}`));
      document.head.appendChild(script);
    });

  const waitForGame = (timeoutMs = 10 * 60 * 1000) =>
    new Promise((resolve) => {
      const started = Date.now();
      const check = () => {
        if (typeof window.__require === "function") return resolve(true);
        if (Date.now() - started > timeoutMs) return resolve(false);
        setTimeout(check, 500);
      };
      check();
    });

  const loadEnabled = async () => {
    const ready = await waitForGame();
    if (!ready) {
      console.warn("[游戏脚本] 游戏模块未就绪，未加载辅助脚本");
      return;
    }
    for (const plugin of PLUGINS) {
      if (!state.config[plugin.id]) continue;
      const savedConsole = snapshotConsole();
      try {
        await loadScript(BASE + plugin.file);
        state.loaded[plugin.id] = "ok";
      } catch (error) {
        state.loaded[plugin.id] = "error";
        console.error("[游戏脚本]", plugin.name, error);
      } finally {
        restoreConsole(savedConsole);
      }
    }
    renderList();
  };

  // ---------------- 开关面板 ----------------
  let panel = null;
  let listEl = null;
  let hintEl = null;
  let dirty = false;

  const statusText = (plugin) => {
    const loaded = state.loaded[plugin.id];
    if (loaded === "ok") return "运行中";
    if (loaded === "error") return "加载失败";
    return state.config[plugin.id] ? "等待游戏" : "未启用";
  };

  const renderList = () => {
    if (!listEl) return;
    listEl.textContent = "";
    for (const plugin of PLUGINS) {
      const row = document.createElement("label");
      row.className = "xgp-row";
      const box = document.createElement("input");
      box.type = "checkbox";
      box.checked = !!state.config[plugin.id];
      box.onchange = () => {
        state.config[plugin.id] = box.checked;
        writeConfig(state.config);
        dirty = true;
        hintEl.style.display = "flex";
      };
      const text = document.createElement("div");
      text.className = "xgp-text";
      const title = document.createElement("div");
      title.className = "xgp-name";
      title.textContent = plugin.name;
      const status = document.createElement("span");
      status.className = "xgp-status";
      status.textContent = statusText(plugin);
      title.appendChild(status);
      const desc = document.createElement("div");
      desc.className = "xgp-desc";
      desc.textContent = plugin.desc;
      text.append(title, desc);
      row.append(box, text);
      listEl.appendChild(row);
    }
  };

  const mountPanel = () => {
    if (!document.body) return;
    const style = document.createElement("style");
    style.textContent = `
      #xgp-btn{position:fixed;left:8px;bottom:8px;z-index:2147483646;padding:4px 10px;border-radius:14px;border:1px solid rgba(255,255,255,.25);background:rgba(17,24,39,.72);color:#e5e7eb;font:12px/1.4 -apple-system,system-ui,sans-serif;cursor:pointer;opacity:.75}
      #xgp-btn:hover{opacity:1}
      #xgp-panel{position:fixed;left:8px;bottom:40px;z-index:2147483647;width:280px;max-width:calc(100vw - 16px);padding:10px;border-radius:10px;background:rgba(17,24,39,.95);color:#e5e7eb;font:12px/1.5 -apple-system,system-ui,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.4);display:none}
      #xgp-panel .xgp-head{display:flex;justify-content:space-between;align-items:center;font-weight:600;margin-bottom:6px}
      #xgp-panel .xgp-close{cursor:pointer;opacity:.7;padding:0 4px}
      #xgp-panel .xgp-row{display:flex;gap:8px;align-items:flex-start;padding:6px 0;border-top:1px solid rgba(255,255,255,.08);cursor:pointer}
      #xgp-panel .xgp-name{font-weight:600;display:flex;justify-content:space-between;gap:6px}
      #xgp-panel .xgp-status{font-weight:400;opacity:.65}
      #xgp-panel .xgp-desc{opacity:.7}
      #xgp-panel .xgp-hint{display:none;justify-content:space-between;align-items:center;margin-top:6px;padding:6px;border-radius:6px;background:rgba(251,191,36,.15);color:#fbbf24}
      #xgp-panel .xgp-hint button{border:0;border-radius:6px;padding:3px 8px;background:#fbbf24;color:#111;cursor:pointer}
    `;
    document.head.appendChild(style);

    const btn = document.createElement("div");
    btn.id = "xgp-btn";
    btn.textContent = "🧩 脚本";

    panel = document.createElement("div");
    panel.id = "xgp-panel";
    const head = document.createElement("div");
    head.className = "xgp-head";
    head.textContent = "游戏辅助脚本";
    const close = document.createElement("span");
    close.className = "xgp-close";
    close.textContent = "✕";
    close.onclick = () => (panel.style.display = "none");
    head.appendChild(close);

    listEl = document.createElement("div");
    hintEl = document.createElement("div");
    hintEl.className = "xgp-hint";
    const hintText = document.createElement("span");
    hintText.textContent = "刷新游戏后生效";
    const reload = document.createElement("button");
    reload.textContent = "立即刷新";
    reload.onclick = () => window.location.reload();
    hintEl.append(hintText, reload);

    panel.append(head, listEl, hintEl);
    btn.onclick = () => {
      const open = panel.style.display === "block";
      panel.style.display = open ? "none" : "block";
      if (!open) renderList();
      if (dirty) hintEl.style.display = "flex";
    };
    document.body.append(btn, panel);
    renderList();
  };

  window.__XYZW_GAME_PLUGINS__ = {
    plugins: PLUGINS.map((p) => ({ ...p })),
    getConfig: () => ({ ...state.config }),
    setEnabled(id, enabled) {
      if (!(id in state.config)) return false;
      state.config[id] = !!enabled;
      writeConfig(state.config);
      return true;
    },
    status: () => ({ ...state.loaded }),
  };

  if (document.body) mountPanel();
  else document.addEventListener("DOMContentLoaded", mountPanel, { once: true });
  loadEnabled();
})();
