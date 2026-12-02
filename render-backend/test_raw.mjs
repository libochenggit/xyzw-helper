import { WebSocket } from "ws";
import { readFileSync } from "fs";

let raw = readFileSync("./test_token_full.json", "utf8");
if (raw.charCodeAt(0) === 0xFEFF) raw = raw.substring(1);
const t = JSON.parse(raw);
console.log("Token:", t.name);

// ========== Test 1: 直接裸 ws，绕过 GameClient ==========
const wsUrl = `wss://xxz-xyzw.hortorgames.com/agent?p=${encodeURIComponent(t.token)}&e=x&lang=chinese`;
console.log("\n=== 裸 ws 测试（绕过 GameClient） ===");
console.log("url:", wsUrl.substring(0, 80) + "...");

const ws = new WebSocket(wsUrl);
ws.binaryType = "arraybuffer";
const start = Date.now();

ws.on("open", () => {
  console.log(`✅ open (${Date.now() - start}ms)`);
  // 立刻发 BON 编码的 role_getroleinfo 命令
  // 先给浏览器先发个心跳格式试试
  setTimeout(() => {
    console.log("→ 等了 2s，准备发命令...");
    // 构造一个简单的 JSON 文本帧（假设游戏支持）
    try {
      // 用 GameClient 的 BON 编码
      import("./lib/gameClient.js").then(({ GameClient }) => {
        const g = new GameClient({roleToken: "test", name: "tmp"}, wsUrl);
        const { payload, seq } = g._encodeCommand("role_getroleinfo", {});
        console.log(`→ 发送 role_getroleinfo seq=${seq}`);
        ws.send(payload);
      });
    } catch (e) {
      console.log("编码失败:", e.message);
    }
  }, 2000);
});

ws.on("message", (data) => {
  const arr = new Uint8Array(data);
  console.log(`📩 message (${arr.length} bytes) 前 30 字节:`, arr.slice(0, 30));
});

ws.on("close", (code, reason) => {
  console.log(`🔌 close after ${Date.now() - start}ms → code=${code} reason="${reason?.toString?.() || "(empty)"}"`);
  process.exit(0);
});

ws.on("error", (err) => {
  console.log(`❌ error:`, err.message);
});

// 15 秒超时
setTimeout(() => {
  console.log("\n⏱️ 15 秒到了，还活着！主动 close");
  ws.close();
}, 15000);
