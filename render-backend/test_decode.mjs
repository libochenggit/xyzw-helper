import { WebSocket } from "ws";
import { readFileSync } from "fs";

let raw = readFileSync("./test_token_full.json", "utf8");
if (raw.charCodeAt(0) === 0xFEFF) raw = raw.substring(1);
const t = JSON.parse(raw);

// 找 GameClient 里的 BON 解码函数
import { GameClient } from "./lib/gameClient.js";
const dummy = new GameClient({roleToken: "test", name: "tmp"}, "wss://xxz-xyzw.hortorgames.com/agent?p=test");

const wsUrl = `wss://xxz-xyzw.hortorgames.com/agent?p=${encodeURIComponent(t.token)}&e=x&lang=chinese`;
const ws = new WebSocket(wsUrl);
const start = Date.now();

ws.on("open", () => console.log(`✅ open (${Date.now() - start}ms)`));

ws.on("message", (data) => {
  const arr = new Uint8Array(data);
  console.log(`\n📩 收到 ${arr.length} 字节：`);
  console.log("hex:", Buffer.from(arr).toString("hex"));
  console.log("bytes:", Array.from(arr).join(","));

  try {
    const decoded = dummy._decodeBON(arr);
    console.log("\n🔑 BON 解码结果:");
    console.log(JSON.stringify(decoded, null, 2));
  } catch (e) {
    console.log("❌ BON 解码失败:", e.message);
    // 尝试纯 UTF-8 字符串
    try { console.log("UTF-8:", Buffer.from(arr).toString("utf8")); } catch {}
  }
});

ws.on("close", (code, reason) => {
  console.log(`\n🔌 close ${Date.now() - start}ms → code=${code}`);
  process.exit(0);
});

setTimeout(() => { console.log("⏱️ 超时"); ws.close(); }, 8000);
