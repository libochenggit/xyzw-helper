// ==UserScript==
// @name         十殿加速
// @namespace    ermao-local
// @version      1.1.1
// @description  十殿试炼战斗加速（Hook NightmareBattlePanel.DEFAULT_TIMESCALE）+ 可选 UI 全局加速
// @match        *://*/*
// @match        file:///*
// @run-at       document-idle
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_addStyle
// @grant        unsafeWindow
// ==/UserScript==

(function () {
  'use strict';

  if (window.__ermaoTenPalaceAccelInstalled) return;
  window.__ermaoTenPalaceAccelInstalled = true;

  var TAG = '[十殿加速]';
  var STORAGE_TEN = 'ten_palace_speed';
  var STORAGE_UI = 'ui_speed';
  var POLL_MS = 300;
  var RETRY_MS = 2500;
  var DEFAULT_TEN = 100;
  var MAX_TEN = 200;
  var MAX_UI = 100;

  var uw = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;

  var state = {
    tenPalace: DEFAULT_TEN,
    uiSpeed: 0,
    panelHooked: false,
    uiApplied: false,
  };

  function log() {
    try {
      var args = [TAG].concat(Array.prototype.slice.call(arguments));
      console.log.apply(console, args);
    } catch (_) {}
  }

  function readStored(key, fallback) {
    try {
      if (typeof GM_getValue === 'function') {
        var gm = GM_getValue(key, null);
        if (gm !== null && gm !== undefined && gm !== '') {
          var gn = Number(gm);
          if (!isNaN(gn)) return gn;
        }
      }
    } catch (_) {}
    try {
      var raw = localStorage.getItem('ermao_' + key);
      if (raw !== null && raw !== '') {
        var ln = Number(raw);
        if (!isNaN(ln)) return ln;
      }
    } catch (_) {}
    return fallback;
  }

  function writeStored(key, value) {
    try {
      if (typeof GM_setValue === 'function') GM_setValue(key, value);
    } catch (_) {}
    try {
      localStorage.setItem('ermao_' + key, String(value));
    } catch (_) {}
  }

  function formatSpeed(v) {
    if (!v || v <= 0) return '关闭';
    return v + 'x';
  }

  function clampTen(v) {
    v = Math.round(Number(v) || 0);
    if (v < 0) v = 0;
    if (v > MAX_TEN) v = MAX_TEN;
    return v;
  }

  function clampUi(v) {
    v = Math.round(Number(v) || 0);
    if (v < 0) v = 0;
    if (v > MAX_UI) v = MAX_UI;
    return v;
  }

  function loadConfig() {
    state.tenPalace = clampTen(readStored(STORAGE_TEN, DEFAULT_TEN));
    state.uiSpeed = clampUi(readStored(STORAGE_UI, 0));
  }

  function saveConfig() {
    writeStored(STORAGE_TEN, state.tenPalace);
    writeStored(STORAGE_UI, state.uiSpeed);
  }

  function safeRequire(id) {
    if (typeof uw.__require !== 'function') return null;
    try {
      return uw.__require(id);
    } catch (_) {
      return null;
    }
  }

  function resolvePanelClass() {
    var ids = [
      'NightmareBattlePanel',
      'ui/nightmare/NightmareBattlePanel',
      '../ui/nightmare/NightmareBattlePanel',
    ];
    for (var i = 0; i < ids.length; i++) {
      var mod = safeRequire(ids[i]);
      if (!mod) continue;
      var cls = mod.NightmareBattlePanel || mod.default || mod;
      if (cls && typeof cls === 'function' && cls.prototype) return cls;
    }
    return null;
  }

  function lockInstanceTimescale(inst, scale) {
    if (!inst || scale <= 0) return false;
    if (inst.__ermaoTenTimescaleLocked === scale) return true;
    try {
      Object.defineProperty(inst, 'DEFAULT_TIMESCALE', {
        get: function () { return scale; },
        set: function () {},
        configurable: true,
      });
      inst.__ermaoTenTimescaleLocked = scale;
      return true;
    } catch (_) {
      try {
        inst.DEFAULT_TIMESCALE = scale;
        return true;
      } catch (_2) {
        return false;
      }
    }
  }

  function applyClassTimescale(cls) {
    if (!cls || state.tenPalace <= 0) return;
    try { cls.DEFAULT_TIMESCALE = state.tenPalace; } catch (_) {}
    try {
      if (cls.prototype) cls.prototype.DEFAULT_TIMESCALE = state.tenPalace;
    } catch (_) {}
  }

  // [集成修改] 防重入：injectNightmareHook 内部的 __require 会再次触发 __require Hook，
  // 原脚本会无限递归导致页面卡死；正在注入时直接返回。
  var injectBusy = false;
  function injectNightmareHook() {
    if (injectBusy) return false;
    injectBusy = true;
    try {
      return injectNightmareHookImpl();
    } finally {
      injectBusy = false;
    }
  }

  function injectNightmareHookImpl() {
    if (state.tenPalace <= 0) {
      state.panelHooked = true;
      return true;
    }

    var cls = resolvePanelClass();
    if (!cls || typeof cls.prototype.onShow !== 'function') return false;

    if (cls.prototype.onShow.__ermaoTenPatched) {
      applyClassTimescale(cls);
      state.panelHooked = true;
      return true;
    }

    var originalOnShow = cls.prototype.onShow;
    cls.prototype.onShow = function () {
      var ret = originalOnShow.apply(this, arguments);
      if (this._originalDefaultTimescale === undefined) {
        this._originalDefaultTimescale = this.DEFAULT_TIMESCALE;
      }
      lockInstanceTimescale(this, state.tenPalace);
      return ret;
    };
    cls.prototype.onShow.__ermaoTenPatched = true;

    applyClassTimescale(cls);
    state.panelHooked = true;
    log('NightmareBattlePanel.onShow 已 Hook，倍率=' + state.tenPalace);
    return true;
  }

  function applyUiEngineSpeed() {
    if (state.uiSpeed <= 0) {
      state.uiApplied = false;
      return true;
    }
    if (!uw.cc || !uw.cc.director || !uw.cc.director.getScheduler()) return false;
    uw.cc.director.getScheduler().setTimeScale(state.uiSpeed);
    state.uiApplied = true;
    return true;
  }

  function pollUntil(fn, onDone) {
    if (fn()) {
      if (onDone) onDone(true);
      return;
    }
    var tries = 0;
    var id = setInterval(function () {
      tries++;
      if (fn() || tries > 200) {
        clearInterval(id);
      }
    }, POLL_MS);
  }

  function installRequireHook() {
    if (typeof uw.__require !== 'function' || uw.__require.__ermaoTenAccelHooked) return;
    var orig = uw.__require;
    uw.__require = function (id) {
      var mod = orig.apply(this, arguments);
      try {
        var sid = String(id || '');
        if (sid.indexOf('NightmareBattlePanel') >= 0 || (mod && mod.NightmareBattlePanel)) {
          injectNightmareHook();
        }
      } catch (_) {}
      return mod;
    };
    try {
      Object.keys(orig).forEach(function (k) { uw.__require[k] = orig[k]; });
    } catch (_) {}
    uw.__require.__ermaoTenAccelHooked = true;
  }

  function tickInstall() {
    installRequireHook();
    if (state.tenPalace > 0) injectNightmareHook();
    if (state.uiSpeed > 0) applyUiEngineSpeed();
  }

  function applyAll(fromUi) {
    loadConfig();
    state.panelHooked = false;
    tickInstall();
    pollUntil(function () {
      tickInstall();
      var tenOk = state.tenPalace <= 0 || state.panelHooked;
      var uiOk = state.uiSpeed <= 0 || state.uiApplied || applyUiEngineSpeed();
      return tenOk && uiOk;
    });
    if (fromUi) {
      log('已应用 — 十殿=' + formatSpeed(state.tenPalace) + '，UI=' + formatSpeed(state.uiSpeed));
    }
  }

  function injectStyles() {
    var css = [
      '#__ermao_ten_accel{',
      '  position:fixed;right:16px;bottom:88px;z-index:2147483646;',
      '  font:12px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;',
      '  color:#eee;user-select:none;',
      '}',
      '#__ermao_fab{',
      '  width:46px;height:46px;border-radius:50%;padding:0;',
      '  border:1px solid rgba(255,255,255,.14);',
      '  background:linear-gradient(160deg,rgba(48,48,56,.92),rgba(22,22,28,.94));',
      '  color:rgba(255,255,255,.92);',
      '  box-shadow:0 6px 18px rgba(0,0,0,.28),inset 0 1px 0 rgba(255,255,255,.1);',
      '  font-size:13px;font-weight:600;font-variant-numeric:tabular-nums;',
      '  letter-spacing:-.02em;line-height:1;',
      '  display:flex;align-items:center;justify-content:center;',
      '  cursor:pointer;touch-action:none;',
      '  transition:transform .18s ease,box-shadow .18s ease,border-color .18s ease,background .18s ease;',
      '}',
      '#__ermao_fab:hover{',
      '  transform:translateY(-1px) scale(1.04);',
      '  border-color:rgba(255,255,255,.28);',
      '  box-shadow:0 8px 22px rgba(0,0,0,.32),inset 0 1px 0 rgba(255,255,255,.14);',
      '}',
      '#__ermao_fab:active{transform:scale(.96);}',
      '#__ermao_fab.off{',
      '  color:rgba(255,255,255,.45);',
      '  border-color:rgba(255,255,255,.08);',
      '  background:linear-gradient(160deg,rgba(36,36,42,.85),rgba(18,18,24,.9));',
      '}',
      '#__ermao_fab .__n{font-size:14px;}',
      '#__ermao_fab .__u{font-size:9px;font-weight:500;opacity:.55;margin-left:1px;}',
      '#__ermao_fab.off .__u{display:none;}',
      '#__ermao_pop{',
      '  display:none;position:absolute;right:0;bottom:56px;',
      '  width:196px;padding:14px;',
      '  background:rgba(20,20,28,.96);',
      '  border:1px solid rgba(255,255,255,.08);',
      '  border-radius:14px;',
      '  box-shadow:0 10px 28px rgba(0,0,0,.4);',
      '}',
      '#__ermao_pop.show{display:block;}',
      '#__ermao_pop .__head{',
      '  display:flex;align-items:center;justify-content:space-between;',
      '  margin-bottom:10px;',
      '}',
      '#__ermao_pop .__title{font-size:13px;font-weight:600;color:#fff;}',
      '#__ermao_pop .__x{',
      '  width:24px;height:24px;border:0;padding:0;',
      '  background:transparent;color:#777;cursor:pointer;font-size:18px;line-height:1;',
      '}',
      '#__ermao_pop .__x:hover{color:#fff;}',
      '#__ermao_pop .__row + .__row{margin-top:12px;}',
      '#__ermao_pop .__label{',
      '  display:flex;justify-content:space-between;margin-bottom:6px;color:#999;',
      '}',
      '#__ermao_pop .__val{color:#fff;font-weight:600;}',
      '#__ermao_pop input[type=range]{width:100%;height:16px;margin:0;accent-color:#bbb;}',
    ].join('\n');
    try {
      if (typeof GM_addStyle === 'function') {
        GM_addStyle(css);
        return;
      }
    } catch (_) {}
    var s = document.createElement('style');
    s.id = '__ermao_ten_accel_style';
    s.textContent = css;
    (document.head || document.documentElement).appendChild(s);
  }

  function createPanel() {
    if (document.getElementById('__ermao_ten_accel')) return;

    injectStyles();
    loadConfig();

    var root = document.createElement('div');
    root.id = '__ermao_ten_accel';

    var fab = document.createElement('button');
    fab.id = '__ermao_fab';
    fab.type = 'button';
    fab.setAttribute('aria-label', '十殿加速');
    fab.title = '十殿加速';

    function updateFabLabel() {
      var on = state.tenPalace > 0;
      fab.classList.toggle('off', !on);
      if (on) {
        fab.innerHTML = '<span class="__n">' + state.tenPalace + '</span><span class="__u">x</span>';
      } else {
        fab.textContent = '关';
      }
    }
    updateFabLabel();

    var pop = document.createElement('div');
    pop.id = '__ermao_pop';
    pop.setAttribute('role', 'dialog');

    var head = document.createElement('div');
    head.className = '__head';

    var title = document.createElement('div');
    title.className = '__title';
    title.textContent = '加速';

    var closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = '__x';
    closeBtn.setAttribute('aria-label', '关闭');
    closeBtn.textContent = '×';

    head.appendChild(title);
    head.appendChild(closeBtn);

    function makeRow(labelText, max, value, onInput) {
      var row = document.createElement('div');
      row.className = '__row';

      var label = document.createElement('div');
      label.className = '__label';
      var left = document.createElement('span');
      left.textContent = labelText;
      var val = document.createElement('span');
      val.className = '__val';
      val.textContent = formatSpeed(value);
      label.appendChild(left);
      label.appendChild(val);

      var slider = document.createElement('input');
      slider.type = 'range';
      slider.min = '0';
      slider.max = String(max);
      slider.step = '1';
      slider.value = String(value);

      slider.addEventListener('input', function () {
        var n = onInput(Number(slider.value));
        slider.value = String(n);
        val.textContent = formatSpeed(n);
        updateFabLabel();
        saveConfig();
        applyAll(true);
      });

      row.appendChild(label);
      row.appendChild(slider);
      return row;
    }

    pop.appendChild(head);
    pop.appendChild(makeRow('十殿', MAX_TEN, state.tenPalace, function (v) {
      state.tenPalace = clampTen(v);
      return state.tenPalace;
    }));
    pop.appendChild(makeRow('UI', MAX_UI, state.uiSpeed, function (v) {
      state.uiSpeed = clampUi(v);
      return state.uiSpeed;
    }));

    root.appendChild(pop);
    root.appendChild(fab);
    document.documentElement.appendChild(root);

    function setOpen(open) {
      if (open) pop.classList.add('show');
      else pop.classList.remove('show');
    }

    var drag = { active: false, moved: false, ox: 0, oy: 0, sx: 0, sy: 0 };

    function placeRoot(left, top) {
      var maxL = Math.max(0, window.innerWidth - 52);
      var maxT = Math.max(0, window.innerHeight - 52);
      left = Math.max(0, Math.min(maxL, left));
      top = Math.max(0, Math.min(maxT, top));
      root.style.left = left + 'px';
      root.style.top = top + 'px';
      root.style.right = 'auto';
      root.style.bottom = 'auto';
    }

    fab.addEventListener('pointerdown', function (e) {
      if (e.button != null && e.button !== 0) return;
      drag.active = true;
      drag.moved = false;
      drag.sx = e.clientX;
      drag.sy = e.clientY;
      var rect = root.getBoundingClientRect();
      drag.ox = e.clientX - rect.left;
      drag.oy = e.clientY - rect.top;
      try { fab.setPointerCapture(e.pointerId); } catch (_) {}
    });

    fab.addEventListener('pointermove', function (e) {
      if (!drag.active) return;
      if (!drag.moved && (Math.abs(e.clientX - drag.sx) > 4 || Math.abs(e.clientY - drag.sy) > 4)) {
        drag.moved = true;
      }
      if (!drag.moved) return;
      placeRoot(e.clientX - drag.ox, e.clientY - drag.oy);
    });

    fab.addEventListener('pointerup', function () {
      drag.active = false;
    });

    fab.addEventListener('click', function (e) {
      e.stopPropagation();
      if (drag.moved) {
        drag.moved = false;
        return;
      }
      setOpen(!pop.classList.contains('show'));
    });

    closeBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      setOpen(false);
    });

    document.addEventListener('click', function (e) {
      if (!root.contains(e.target)) setOpen(false);
    });
  }

  uw.__ermaoApplyTenPalaceSpeed = function (ten, ui) {
    if (ten != null) state.tenPalace = clampTen(ten);
    if (ui != null) state.uiSpeed = clampUi(ui);
    saveConfig();
    applyAll(true);
  };

  uw.__ermaoTenPalaceSpeedStatus = function () {
    return {
      tenPalace: state.tenPalace,
      uiSpeed: state.uiSpeed,
      panelHooked: state.panelHooked,
      uiApplied: state.uiApplied,
    };
  };

  function boot() {
    loadConfig();
    createPanel();
    applyAll(false);
    setInterval(tickInstall, RETRY_MS);
    log('已加载 — 十殿=' + formatSpeed(state.tenPalace) + '，UI=' + formatSpeed(state.uiSpeed));
  }

  if (document.body) {
    boot();
  } else {
    document.addEventListener('DOMContentLoaded', boot);
  }
})();
