/**
 * Node 环境补齐浏览器全局对象：复用的模块会读写 localStorage（每账号的日常设置等）。
 * 数据持久化到 XYZW_AUTOMATION_DATA 目录下的 localStorage.json。
 */
import fs from "node:fs";
import path from "node:path";

const dataDir = process.env.XYZW_AUTOMATION_DATA || path.resolve("data");
fs.mkdirSync(dataDir, { recursive: true });
const storeFile = path.join(dataDir, "localStorage.json");

let data = {};
try {
  data = JSON.parse(fs.readFileSync(storeFile, "utf8")) || {};
} catch {
  data = {};
}

let saveTimer = null;
const persist = () => {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    fs.writeFileSync(storeFile, JSON.stringify(data));
  }, 200);
};

// 部分模块会挂调试对象到 window 上（如 logger.js 的 window.wsDebug）
if (typeof globalThis.window === "undefined") globalThis.window = globalThis;

if (typeof globalThis.localStorage === "undefined") {
  globalThis.localStorage = {
    getItem: (k) =>
      Object.prototype.hasOwnProperty.call(data, k) ? data[k] : null,
    setItem: (k, v) => {
      data[k] = String(v);
      persist();
    },
    removeItem: (k) => {
      delete data[k];
      persist();
    },
    clear: () => {
      data = {};
      persist();
    },
    key: (i) => Object.keys(data)[i] ?? null,
    get length() {
      return Object.keys(data).length;
    },
  };
}
