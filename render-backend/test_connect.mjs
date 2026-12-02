import { GameClient } from "./lib/gameClient.js";
import { readFileSync } from "fs";

let raw = readFileSync("./test_token_full.json", "utf8");
if (raw.charCodeAt(0) === 0xFEFF) raw = raw.substring(1);
const t = JSON.parse(raw);
console.log("=== Test with REAL Supabase token ===");
console.log("Token name:", t.name, "roleid:", t.roleid);

let tokenData = JSON.parse(t.token);
tokenData.name = t.name;

const wsUrl_v1 = `wss://xxz-xyzw.hortorgames.com/agent?p=${encodeURIComponent(t.token)}&e=x&lang=chinese`;
console.log("\n--- Test 1: encodeURIComponent(full JSON token) ---");
console.log("wsUrl:", wsUrl_v1.substring(0, 80) + "...");
await tryConnect(tokenData, wsUrl_v1);

const client2 = new GameClient(tokenData);
console.log("\n--- Test 2: GameClient default (JSON.stringify roleToken+sessId...) ---");
console.log("wsUrl:", client2._wsUrl.substring(0, 80) + "...");
await tryConnect(tokenData, client2._wsUrl);

const wsUrl_v3 = `wss://xxz-xyzw.hortorgames.com/agent?p=${encodeURIComponent(tokenData.roleToken)}&e=x&lang=chinese`;
console.log("\n--- Test 3: encodeURIComponent(roleToken only) — FRONTEND style ---");
console.log("wsUrl:", wsUrl_v3.substring(0, 80) + "...");
await tryConnect(tokenData, wsUrl_v3);

async function tryConnect(tokenData, wsUrl) {
  const client = new GameClient(tokenData, wsUrl);
  try {
    const start = Date.now();
    await client.connect(15000);
    console.log(`✅ CONNECT OK (${Date.now() - start}ms)`);
    const info = await client.sendWithPromise("role_getroleinfo", {}, 8000);
    console.log(`✅ ROLE_INFO: name=${info?.roleName} level=${info?.level}`);
    client.disconnect();
  } catch (e) {
    console.log(`❌ FAIL: ${e.message}`);
  }
}
