import { WebSocket } from "ws";
import { readFileSync } from "fs";
import { parse, getEnc } from "./lib/bonProtocol.js";

let raw = readFileSync("./test_token_full.json", "utf8");
if (raw.charCodeAt(0) === 0xFEFF) raw = raw.substring(1);
const t = JSON.parse(raw);

const wsUrl = `wss://xxz-xyzw.hortorgames.com/agent?p=${encodeURIComponent(t.token)}&e=x&lang=chinese`;
const ws = new WebSocket(wsUrl);
const start = Date.now();

ws.on("open", () => console.log(`✅ open (${Date.now() - start}ms)`));

ws.on("message", (data) => {
  const arr = new Uint8Array(data);
  console.log(`\n📩 收到 ${arr.length} 字节`);
  try {
    const decoded = parse(arr, getEnc("auto"));
    console.log("\n🔑 _raw:");
    console.log(JSON.stringify(decoded._raw, null, 2));
    console.log("\n🔑 rawData:");
    console.log(JSON.stringify(decoded.rawData, null, 2));
  } catch (e) {
    console.log("❌ 解码失败:", e.message);
  }
});

ws.on("close", (code) => {
  console.log(`\n🔌 close ${Date.now() - start}ms → code=${code}`);
  process.exit(0);
});

setTimeout(() => { console.log("⏱️ 超时"); ws.close(); }, 8000);
