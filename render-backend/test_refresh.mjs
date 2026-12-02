// 测试 refreshTokenFromBin — 用假 BIN 看 HTTP + BON 解析链路是否正常
import { readFileSync } from "fs";

// 1. 先把 token 文件的 base64Token 拿出来（BIN bytes 通常是 base64Token 解码后的二进制）
let raw = readFileSync("./test_token_full.json", "utf8");
if (raw.charCodeAt(0) === 0xFEFF) raw = raw.substring(1);
const t = JSON.parse(raw);

// token 是 JSON string 了，里面有 roleToken — 这是 WebSocket 用的，不是 BIN
// 我先看看能不能从 token 里还原出 BIN（不能的，BIN 是独立的）
// 但让我用一段假 base64 测试链路通不通

const fakeBinBytes = Buffer.from([0x01, 0x02, 0x03, 0x04, 0x05]);
const fakeBinBase64 = fakeBinBytes.toString("base64");

console.log("=== 测试 refreshTokenFromBin 链路 ===");
console.log("假 BIN base64:", fakeBinBase64);

const res = await fetch("https://xxz-xyzw.hortorgames.com/login/authuser?_seq=1", {
  method: "POST",
  headers: {
    "Content-Type": "application/octet-stream",
    referrerPolicy: "no-referrer",
  },
  body: fakeBinBytes,
});

console.log("HTTP status:", res.status);
const arrBuf = await res.arrayBuffer();
const arr = new Uint8Array(arrBuf);
console.log("响应长度:", arr.length, "字节");
console.log("响应前 20 字节:", Array.from(arr.slice(0, 20)).join(","));

if (arr.length > 0) {
  const { g_utils } = await import("./lib/bonProtocol.js");
  try {
    const msg = g_utils.parse(arr);
    const data = msg.getData();
    console.log("✅ BON 解析成功！data keys:", Object.keys(data || {}).join(", "));
    console.log("完整 data:", JSON.stringify(data, null, 2).substring(0, 500));
  } catch (e) {
    console.log("❌ BON 解析失败:", e.message);
    // 可能是文本错误
    console.log("原始文本:", Buffer.from(arr).toString("utf8"));
  }
}
