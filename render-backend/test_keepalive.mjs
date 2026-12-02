// 模拟 Railway 长连接模式：connect 后保持心跳，等几秒发命令
import { GameClient } from "./lib/gameClient.js";
import { readFileSync } from "fs";

let raw = readFileSync("./test_token_full.json", "utf8");
if (raw.charCodeAt(0) === 0xFEFF) raw = raw.substring(1);
const t = JSON.parse(raw);
console.log("=== 长连接保活测试（模拟 Railway 新逻辑） ===");
console.log("Token:", t.name, "roleid:", t.roleid);

let tokenData = JSON.parse(t.token);
tokenData.name = t.name;
const wsUrl = `wss://xxz-xyzw.hortorgames.com/agent?p=${encodeURIComponent(t.token)}&e=x&lang=chinese`;
const client = new GameClient(tokenData, wsUrl);

// 断线自动重连（模拟 ensureWs 里的 close handler）
client.ws?.on("close", async (code, reason) => {
  console.log(`🔌 断线！code=${code} reason=${reason?.toString?.()}`);
});

try {
  console.log("\n1️⃣  connect...");
  await client.connect(15000);
  console.log("✅ connect 成功");

  // 心跳会自动跑（GameClient 里 2s 一次）
  console.log("2️⃣  保持心跳保活 25 秒...");
  await new Promise((r) => setTimeout(r, 25000));

  console.log("\n3️⃣  发 role_getroleinfo 命令...");
  const info = await client.sendWithPromise("role_getroleinfo", {}, 8000);
  console.log("✅ ROLE_INFO:", info?.roleName, "level:", info?.level);

  console.log("\n4️⃣  再发 system_signinreward...");
  const signin = await client.sendWithPromise("system_signinreward", {}, 8000);
  console.log("✅ signin:", signin?.resultCode ?? signin?.code ?? "ok");

  console.log("\n5️⃣  再等 15 秒...");
  await new Promise((r) => setTimeout(r, 15000));

  console.log("\n6️⃣  再发一次 role_getroleinfo...");
  const info2 = await client.sendWithPromise("role_getroleinfo", {}, 8000);
  console.log("✅ ROLE_INFO:", info2?.roleName, "level:", info2?.level);

  console.log("\n🎉 测试通过！长连接 + 心跳保活模式有效");
  client.disconnect();
} catch (e) {
  console.log("\n❌ 测试失败:", e.message);
  try { client.disconnect(); } catch {}
  process.exit(1);
}
