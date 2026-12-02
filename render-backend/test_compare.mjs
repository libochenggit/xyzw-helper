import { GameClient } from "./lib/gameClient.js";

async function test(name, wsUrl) {
  console.log(`\n--- ${name} ---`);
  const tokenData = { roleToken: "fake", roleId: 1, name: "test" };
  const client = new GameClient(tokenData, wsUrl);
  let aliveMs = 0;
  let closed = false;
  const start = Date.now();
  client.ws?.once("close", (code, reason) => {
    aliveMs = Date.now() - start;
    closed = true;
    console.log(`🔌 close after ${aliveMs}ms → code=${code} reason="${reason?.toString?.() || "(empty)"}"`);
  });
  try {
    await client.connect(10000);
    console.log(`✅ open 事件（${Date.now() - start}ms）`);
    // 等 8 秒看会不会被踢
    await new Promise((r) => setTimeout(r, 8000));
    if (!closed) {
      console.log(`🔥 8 秒后还活着！！！`);
      client.disconnect();
    }
  } catch (e) {
    console.log(`❌ connect 失败: ${e.message}`);
  }
}

// Test A: 跟 ws-test 一样的假 token
await test("假 token p=test", "wss://xxz-xyzw.hortorgames.com/agent?p=test&e=x&lang=chinese");

// 等一下再测真实 token
await new Promise((r) => setTimeout(r, 1500));

// Test B: 真实过期 token（从文件读）
import { readFileSync } from "fs";
let raw = readFileSync("./test_token_full.json", "utf8");
if (raw.charCodeAt(0) === 0xFEFF) raw = raw.substring(1);
const t = JSON.parse(raw);
console.log("\n=== 真实 token 信息 ===");
console.log("name:", t.name);
console.log("token 前 80 字:", t.token.substring(0, 80));
const wsUrl_real = `wss://xxz-xyzw.hortorgames.com/agent?p=${encodeURIComponent(t.token)}&e=x&lang=chinese`;
await test("真实过期 token", wsUrl_real);
