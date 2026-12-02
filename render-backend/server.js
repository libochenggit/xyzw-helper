import process from "node:process";
import { createClient } from "@supabase/supabase-js";
import cors from "cors";
/**
 * XYZW 游戏自动化后端 - Express + Supabase + Render
 */
import dotenv from "dotenv";
import express from "express";
import cron from "node-cron";
import WebSocket from "ws";
import { createApiKeyMiddleware } from "./lib/apiKeyAuth.js";
import { GameClient } from "./lib/gameClient.js";

dotenv.config();

// ==================== 工具函数 ====================
function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

const app = express();
app.use(cors());
app.use(express.json());

// ==================== Supabase 客户端 ====================
// supabase-js 2.40+ 在 Node.js < 22 时要求显式传入 WebSocket 实现
const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_KEY,
  { realtime: { transport: WebSocket } },
);

// ==================== 任务定义 ====================
const TASK_DEFINITIONS = {
  signIn: {
    name: "签到",
    commands: [{ cmd: "system_signinreward", params: {} }],
  },
  claimHangup: {
    name: "领取挂机奖励",
    commands: [{ cmd: "system_claimhangupreward", params: {} }],
  },
  claimDaily: {
    name: "领取日常奖励",
    commands: [{ cmd: "task_claimdailyreward", params: { rewardId: 0 } }],
  },
  claimDailyPoint: {
    name: "领取每日积分",
    commands: [{ cmd: "task_claimdailypoint", params: { taskId: 1 } }],
  },
  climbTower: {
    name: "爬塔领奖励",
    commands: [
      { cmd: "tower_getinfo", params: {} },
      { cmd: "tower_claimreward", params: {} },
    ],
  },
  climbWeirdTower: {
    name: "怪异塔",
    commands: [
      { cmd: "evotower_getinfo", params: {} },
      { cmd: "evotower_claimreward", params: {} },
    ],
  },
  arenaFight: {
    name: "竞技场",
    commands: [
      { cmd: "arena_startarea", params: {} },
      { cmd: "arena_getareatarget", params: { refresh: false } },
    ],
  },
  claimMail: {
    name: "领取邮件附件",
    commands: [{ cmd: "mail_claimallattachment", params: { category: 0 } }],
  },
  legacyHangup: {
    name: "功法挂机",
    commands: [
      { cmd: "legacy_getinfo", params: {} },
      { cmd: "legacy_claimhangup", params: {} },
    ],
  },
  heroRecruit: {
    name: "武将招募",
    commands: [
      {
        cmd: "hero_recruit",
        params: { byClub: false, recruitNumber: 1, recruitType: 3 },
      },
    ],
  },
  studyGame: {
    name: "学习问答",
    commands: [{ cmd: "study_startgame", params: {} }],
  },
  genieSweep: {
    name: "灯神",
    commands: [{ cmd: "genie_sweep", params: { genieId: 1 } }],
  },
  openBox: {
    name: "开箱",
    commands: [{ cmd: "item_openbox", params: { itemId: 2001, number: 10 } }],
  },
  legionSignIn: {
    name: "军团签到",
    commands: [
      { cmd: "legion_getinfo", params: {} },
      { cmd: "legion_signin", params: {} },
    ],
  },
  bossTower: {
    name: "咸王宝库",
    commands: [
      { cmd: "bosstower_getinfo", params: {} },
      { cmd: "bosstower_startboss", params: {} },
      { cmd: "bosstower_startbox", params: {} },
    ],
  },
  mergeBox: {
    name: "合并魔盒",
    commands: [
      { cmd: "mergebox_getinfo", params: {} },
      { cmd: "mergebox_claimfreeenergy", params: {} },
      { cmd: "mergebox_openbox", params: {} },
    ],
  },
  clubSignupCamp: {
    name: "自动报名营地",
    requireLeader: true,
    commands: [{ cmd: "legionmatch_signup", params: {} }],
  },
  clubSignupSalt: {
    name: "自动报名盐场",
    requireLeader: true,
    commands: [{ cmd: "legion_signup", params: {} }],
  },
  clubSignupPeach: {
    name: "自动报名蟠桃",
    requireLeader: true,
    commands: [{ cmd: "legion_payloadsignup", params: {} }],
  },
  dailyBundle: {
    name: "一键日常",
    commands: [
      { cmd: "system_signinreward", params: {} },
      { cmd: "system_claimhangupreward", params: {} },
      { cmd: "task_claimdailyreward", params: { rewardId: 0 } },
      { cmd: "tower_getinfo", params: {} },
      { cmd: "tower_claimreward", params: {} },
      { cmd: "mail_claimallattachment", params: { category: 0 } },
      { cmd: "legacy_getinfo", params: {} },
      { cmd: "legacy_claimhangup", params: {} },
    ],
  },
};

// ==================== 日志存储 ====================
const LOG_MAX = 500;
const logs = [];

function addLog(level, category, message, meta = {}) {
  const entry = {
    ts: new Date().toISOString(),
    level,
    category,
    message,
    ...meta,
  };
  logs.unshift(entry);
  if (logs.length > LOG_MAX) logs.pop();
  console.log(`[${level}] [${category}] ${message}`, meta);
}

// ==================== Token 加载 ====================
async function loadTokens() {
  const { data, error } = await supabase
    .from("tokens")
    .select("*")
    .eq("enabled", true);
  if (error) {
    addLog("ERROR", "supabase", "加载tokens失败", { error: error.message });
    return [];
  }
  addLog("INFO", "supabase", `加载${data?.length || 0}个tokens`);
  return data || [];
}

// ==================== 俱乐部报名辅助 ====================
// 职位：1=会长(团长) 2=副会长(副团长) 0=普通成员
const LEADER_JOBS = [1, 2];

/** 报名窗口未开放 / 已报名等属于正常跳过，不计为错误 */
function isSignupSkipMessage(message) {
  return /不在规定时间|未到报名|报名阶段|已报名|已参加|重复报名|4800080/.test(
    String(message || ""),
  );
}

/**
 * 通过 legion_getinfo 查询指定角色在俱乐部的职位
 * @returns {Promise<number|null>} 1/2/0，查询失败返回 null
 */
async function getClubJob(client, roleId) {
  try {
    const legion = await client.sendWithPromise("legion_getinfo", {}, 8000);
    const members = legion?.info?.members || {};
    const member = members[roleId] ?? members[String(roleId)];
    if (!member) return null;
    const job = Number(member.job);
    return Number.isFinite(job) ? job : null;
  } catch {
    return null;
  }
}

/**
 * 报名类任务：只有会长/副会长才执行，其他人返回跳过结果由调用方汇总
 * @returns {Promise<{skipped: boolean, reason?: string}>}
 */
async function runLeaderSignupCommands(client, task, token, roleInfo, commands) {
  const roleId = roleInfo?.role?.roleId;
  const job = roleId === undefined ? null : await getClubJob(client, roleId);

  if (!LEADER_JOBS.includes(job)) {
    return {
      skipped: true,
      reason:
        job === null ? "未获取到俱乐部职位" : "当前账号不是团长/副团长",
    };
  }

  for (const { cmd } of commands) {
    try {
      await client.sendWithPromise(cmd, {}, 8000);
      addLog("INFO", "task", `[${token.name}] ${cmd}: OK`, { taskId: task.id });
      await logToDb(task.id, token.name, cmd, "success");
    } catch (err) {
      const msg = err.message || "未知错误";
      if (isSignupSkipMessage(msg)) {
        addLog("INFO", "task", `[${token.name}] ${cmd}: ${msg}（跳过）`, {
          taskId: task.id,
        });
        await logToDb(task.id, token.name, cmd, "skipped", msg);
      } else {
        addLog("ERROR", "task", `[${token.name}] ${cmd}: ${msg}`, {
          taskId: task.id,
        });
        await logToDb(task.id, token.name, cmd, "error", msg);
      }
    }
    await sleep(500);
  }
  return { skipped: false };
}

// ==================== 任务执行引擎 ====================
async function executeTask(task) {
  addLog("INFO", "task", `开始执行任务: ${task.name}`, { taskId: task.id });

  // 兼容旧字段 token_ids 和新字段 selected_tokens
  let tokenIds = task.selected_tokens || task.token_ids;
  if (typeof tokenIds === "string") {
    try {
      tokenIds = JSON.parse(tokenIds);
    } catch {
      tokenIds = [];
    }
  }
  if (!Array.isArray(tokenIds) || tokenIds.length === 0) {
    addLog("WARN", "task", "没有选中的token，跳过", { taskId: task.id });
    return;
  }

  // 支持多任务：selected_tasks 是数组，每个元素是 TASK_DEFINITIONS 的 key
  let taskKeys = task.selected_tasks;
  if (typeof taskKeys === "string") {
    try {
      taskKeys = JSON.parse(taskKeys);
    } catch {
      taskKeys = [];
    }
  }
  // 兼容旧字段 task_type（单个任务）
  if ((!Array.isArray(taskKeys) || taskKeys.length === 0) && task.task_type) {
    taskKeys = [task.task_type];
  }
  if (!Array.isArray(taskKeys) || taskKeys.length === 0) {
    addLog("ERROR", "task", "没有选择任何任务类型", { taskId: task.id });
    return;
  }

  // 收集所有需要执行的命令（去重）
  // 报名类命令需要先校验职位，单独收集
  const allCommands = [];
  const leaderCommands = [];
  const seenCmds = new Set();
  const seenLeaderCmds = new Set();
  for (const key of taskKeys) {
    const taskDef = TASK_DEFINITIONS[key];
    if (!taskDef) {
      addLog("WARN", "task", `未知任务类型: ${key}，跳过`, { taskId: task.id });
      continue;
    }
    const bucket = taskDef.requireLeader ? leaderCommands : allCommands;
    const seen = taskDef.requireLeader ? seenLeaderCmds : seenCmds;
    for (const cmd of taskDef.commands) {
      const cmdKey = cmd.cmd + JSON.stringify(cmd.params);
      if (!seen.has(cmdKey)) {
        seen.add(cmdKey);
        bucket.push(cmd);
      }
    }
  }
  if (allCommands.length === 0 && leaderCommands.length === 0) {
    addLog("ERROR", "task", "没有有效的命令可执行", { taskId: task.id });
    return;
  }

  const allTokens = await loadTokens();
  const targetTokens = allTokens.filter(
    (t) => tokenIds.includes(t.id) || tokenIds.includes(String(t.roleid)),
  );
  if (targetTokens.length === 0) {
    addLog("WARN", "task", "没有找到匹配的tokens", { taskId: task.id });
    return;
  }

  addLog("INFO", "task", `将执行于 ${targetTokens.length} 个角色`, {
    taskId: task.id,
  });

  // 报名类任务被跳过的账号，循环结束后汇总成一条日志，避免刷屏
  const signupSkips = [];

  for (const token of targetTokens) {
    try {
      // ✅ 复用长连接池（第一次可能新建，后续直接复用）
      const client = await ensureWs(token);
      let roleInfo = null;
      try {
        roleInfo = await client.sendWithPromise("role_getroleinfo", {}, 8000);
        await sleep(500);
      } catch (e) {
        addLog("WARN", "task", `获取角色信息失败 (${token.name})`, {
          error: e.message,
        });
      }

      // 报名类任务：先校验团长/副团长职位
      if (leaderCommands.length > 0) {
        const signupResult = await runLeaderSignupCommands(
          client,
          task,
          token,
          roleInfo,
          leaderCommands,
        );
        if (signupResult?.skipped) {
          signupSkips.push(`${token.name}(${signupResult.reason})`);
        }
      }

      // 常规任务
      if (allCommands.length > 0) {
        const cmdResults = await client.executeBatch(allCommands, 800);

        for (const r of cmdResults) {
          const logLevel = r.success ? "INFO" : "ERROR";
          addLog(
            logLevel,
            "task",
            `[${token.name}] ${r.cmd}: ${r.success ? "OK" : r.error}`,
            { taskId: task.id },
          );
          await logToDb(
            task.id,
            token.name,
            r.cmd,
            r.success ? "success" : "error",
            r.success ? undefined : r.error,
          );
        }
      }
    } catch (err) {
      addLog("ERROR", "task", `执行失败 (${token.name}): ${err.message}`, {
        taskId: task.id,
      });
      await logToDb(
        task.id,
        token.name,
        taskKeys.join(","),
        "error",
        err.message,
      );
    }
    // ⚠️ 不再 disconnect！保持长连接，下次 cron 直接复用
    await sleep(1500);
  }

  if (signupSkips.length > 0) {
    const detail = signupSkips.join("、");
    addLog("INFO", "task", `跳过 ${signupSkips.length} 个账号的报名`, {
      taskId: task.id,
      detail,
    });
    await logToDb(
      task.id,
      "多个角色",
      "报名",
      "skipped",
      `${signupSkips.length} 个账号非团长/副团长，已跳过: ${detail}`,
    );
  }

  await supabase
    .from("cron_tasks")
    .update({ last_run_at: new Date().toISOString() })
    .eq("id", task.id);
  addLog("INFO", "task", `任务完成: ${task.name}`, { taskId: task.id });
}

async function logToDb(taskId, tokenName, taskType, status, message) {
  try {
    await supabase.from("task_logs").insert({
      task_id: taskId,
      token_name: tokenName,
      task_type: taskType,
      status,
      message: message || null,
    });
  } catch (e) {
    console.error("写入日志失败:", e.message);
  }
}

// ==================== 定时任务调度 ====================
const cronJobs = new Map();

// ==================== 长连接池 ====================
// key = token.id (Supabase UUID) 或 token.roleid；value = GameClient
const wsPool = new Map();
const WS_RECONNECT_DELAY = 10_000; // 断线重连延迟 10s

/**
 * 用 BIN 凭据向游戏服务器换 token（等价于前端 transformToken）
 * POST https://xxz-xyzw.hortorgames.com/login/authuser → BON 响应 → 新 token JSON
 * @param {string} binBase64 - base64 编码的 BIN bytes
 * @returns {Promise<string>} 新 token JSON（包含 roleToken/roleId/sessId/connId/isRestore）
 */
async function refreshTokenFromBin(binBase64) {
  const binBytes = Buffer.from(binBase64, "base64");
  const res = await fetch("https://xxz-xyzw.hortorgames.com/login/authuser?_seq=1", {
    method: "POST",
    headers: {
      "Content-Type": "application/octet-stream",
      referrerPolicy: "no-referrer",
    },
    body: binBytes,
  });
  if (!res.ok) throw new Error(`authuser HTTP ${res.status}`);
  const arrBuf = await res.arrayBuffer();
  const { g_utils } = await import("./lib/bonProtocol.js");
  const msg = g_utils.parse(new Uint8Array(arrBuf));
  const data = msg.getData();
  const now = Date.now();
  const sessId = now * 100 + Math.floor(Math.random() * 100);
  const connId = now + Math.floor(Math.random() * 10);
  return JSON.stringify({ ...data, sessId, connId, isRestore: 0 });
}

/**
 * 判断一个连接是否因 token 过期失效
 * 游戏服务器会先发 _sys/fatal {error:"token expired"} 然后 close code=1006
 */
function isTokenExpiredError(errMsg) {
  if (!errMsg) return false;
  const lower = String(errMsg).toLowerCase();
  return lower.includes("token expired") || lower.includes("fatal");
}

async function ensureWs(token) {
  /**
   * 获取一个 token 对应的 GameClient：
   * - 如果 wsPool 里有且已连接 → 直接复用
   * - 如果有但断了 → 重连
   * - 如果没有 → 新建并连接
   * 返回 GameClient（已连接成功）。失败时 throw。
   */
  const poolKey = token.id || String(token.roleid);
  let client = wsPool.get(poolKey);

  if (client?.connected && client.ws?.readyState === 1) {
    return client; // ✅ 复用已有长连接
  }

  // 构造 tokenData + wsUrl（与 executeTask 完全一致）
  let tokenData, wsUrl = token.ws_url;
  try {
    if (
      typeof token.token === "string" &&
      (token.token.startsWith("{") || token.token.startsWith("["))
    ) {
      tokenData = JSON.parse(token.token);
    } else {
      const roleId = token.roleid ?? token.roleId;
      tokenData = { roleToken: token.token, roleId };
    }
    if (!wsUrl && typeof token.token === "string") {
      wsUrl = `wss://xxz-xyzw.hortorgames.com/agent?p=${encodeURIComponent(token.token)}&e=x&lang=chinese`;
    }
  } catch (e) {
    addLog("ERROR", "ws", `Token解析失败: ${token?.name}`, { error: e.message });
    throw e;
  }

  tokenData.name = token.name;

  // 清理旧连接（如果有）
  if (client) {
    try { client.disconnect(); } catch {}
  }

  const { GameClient } = await import("./lib/gameClient.js");
  client = new GameClient(tokenData, wsUrl);

  // 监听断线自动重连（长连接保活的关键）
  client.ws?.on("close", async () => {
    addLog("WARN", "ws", `[${token.name}] 长连接断开，${WS_RECONNECT_DELAY / 1000}s 后重连`);
    wsPool.delete(poolKey);
    setTimeout(async () => {
      try {
        // 先检查是不是 token 过期 → 如果是，用 bin_credential 自动换！
        const { data: freshT } = await supabase
          .from("tokens")
          .select("*")
          .eq("id", poolKey)
          .limit(1);
        if (freshT?.[0]?.bin_credential) {
          addLog("INFO", "ws", `[${token.name}] 尝试用 BIN 凭据刷新 token...`);
          try {
            const newTokenJson = await refreshTokenFromBin(freshT[0].bin_credential);
            addLog("INFO", "ws", `[${token.name}] ✅ 新 token 已获取`);
            // 更新 Supabase
            const { error: upErr } = await supabase
              .from("tokens")
              .update({ token: newTokenJson })
              .eq("id", poolKey);
            if (upErr) addLog("WARN", "ws", `[${token.name}] 更新 Supabase token 失败: ${upErr.message}`);
            // 用新 token 重连
            await ensureWs({ ...freshT[0], token: newTokenJson });
            addLog("INFO", "ws", `[${token.name}] 🔄 用新 token 重连成功 ✅`);
            return;
          } catch (refreshErr) {
            addLog("WARN", "ws", `[${token.name}] BIN 刷新失败: ${refreshErr.message}，尝试原 token 重连`);
          }
        }
        await ensureWs(token);
        addLog("INFO", "ws", `[${token.name}] 重连成功 ✅`);
      } catch (e) {
        addLog("ERROR", "ws", `[${token.name}] 重连失败: ${e.message}`);
      }
    }, WS_RECONNECT_DELAY);
  });

  await client.connect(15000);
  wsPool.set(poolKey, client);
  return client;
}

async function preConnectAllTokens() {
  /** 启动时预连所有 enabled token，建立长连接池 */
  addLog("INFO", "ws", "开始预连接所有 token 长连接...");
  try {
    const { data: tokens } = await supabase
      .from("tokens")
      .select("*")
      .eq("enabled", true);
    if (!tokens?.length) {
      addLog("WARN", "ws", "没有 enabled 的 tokens，跳过预连接");
      return;
    }
    let ok = 0, fail = 0;
    for (const t of tokens) {
      try {
        await ensureWs(t);
        ok++;
      } catch (e) {
        fail++;
        addLog("WARN", "ws", `预连接失败 [${t.name}]: ${e.message}`);
      }
      await new Promise((r) => setTimeout(r, 300)); // 稍微错开
    }
    addLog("INFO", "ws", `预连接完成: ${ok} 成功, ${fail} 失败`);
  } catch (e) {
    addLog("ERROR", "ws", `预连接异常: ${e.message}`);
  }
}

async function registerAllCrons() {
  for (const job of cronJobs.values()) job.stop();
  cronJobs.clear();

  const { data: tasks } = await supabase
    .from("cron_tasks")
    .select("*")
    .eq("enabled", true);
  if (!tasks) return;

  for (const task of tasks) {
    registerCron(task);
  }
  addLog("INFO", "cron", `已注册 ${tasks.length} 个定时任务`);
}

function registerCron(task) {
  if (cronJobs.has(task.id)) {
    cronJobs.get(task.id).stop();
  }
  // 兼容旧字段 cron_expression 和新字段 cron_expr
  const cronExpr = task.cron_expr || task.cron_expression;
  if (!task.enabled || !cronExpr) return;

  try {
    const job = cron.schedule(
      cronExpr,
      () => {
        executeTask(task).catch((err) => {
          addLog("ERROR", "cron", `任务执行异常: ${task.name}`, {
            error: err.message,
          });
        });
      },
      { timezone: "Asia/Shanghai" },
    );
    cronJobs.set(task.id, job);
    addLog(
      "INFO",
      "cron",
      `注册定时任务: ${task.name} (${cronExpr} Asia/Shanghai)`,
    );
  } catch (err) {
    addLog("ERROR", "cron", `注册失败: ${task.name}`, { error: err.message });
  }
}

async function init() {
  addLog("INFO", "server", "服务器启动中...");
  addLog("INFO", "server", `Supabase: ${process.env.SUPABASE_URL}`);

  await registerAllCrons();

  // 启动长连接池（后台异步，不阻塞服务启动）
  preConnectAllTokens().catch((e) =>
    addLog("ERROR", "server", `预连接异常: ${e.message}`),
  );

  // 每 5 分钟巡检 wsPool，断开的尝试重连
  setInterval(async () => {
    let broken = 0, fixed = 0;
    for (const [key, client] of wsPool) {
      if (!client.connected || client.ws?.readyState !== 1) {
        broken++;
        try {
          // 从 Supabase 拉最新 token 重试
          const { data: ts } = await supabase
            .from("tokens")
            .select("*")
            .or(`id.eq.${key},roleid.eq.${key}`)
            .limit(1);
          if (ts?.length) {
            wsPool.delete(key);
            await ensureWs(ts[0]);
            fixed++;
          }
        } catch {}
      }
    }
    if (broken > 0) {
      addLog("INFO", "ws", `wsPool 巡检: ${broken} 断开, ${fixed} 重连成功 (当前 ${wsPool.size})`);
    }
  }, 5 * 60 * 1000);

  // 每天中午12点清理前一天的任务日志
  cron.schedule(
    "0 12 * * *",
    async () => {
      addLog("INFO", "cron", "执行每日日志清理...");
      try {
        const yesterday = new Date();
        yesterday.setDate(yesterday.getDate() - 1);
        yesterday.setHours(0, 0, 0, 0);
        const { error } = await supabase
          .from("task_logs")
          .delete()
          .lt("created_at", yesterday.toISOString());
        if (error) {
          addLog("ERROR", "cron", "日志清理失败", { error: error.message });
        } else {
          addLog("INFO", "cron", "已清理前一天及更早的任务日志");
        }
      } catch (err) {
        addLog("ERROR", "cron", "日志清理异常", { error: err.message });
      }
    },
    { timezone: "Asia/Shanghai" },
  );

  setInterval(
    async () => {
      addLog("INFO", "cron", "重新加载定时任务配置...");
      await registerAllCrons();
    },
    5 * 60 * 1000,
  );

  addLog("INFO", "server", "服务器就绪");
}

// ==================== API 路由 ====================

app.get("/health", (req, res) => {
  res.json({
    status: "ok",
    time: new Date().toISOString(),
    activeCrons: cronJobs.size,
    logsInMemory: logs.length,
  });
});

// Debug endpoint: test WebSocket connectivity from this container
app.get("/api/debug/ws-test", async (req, res) => {
  const { WebSocket } = await import("ws");
  const dns = await import("dns");
  const target = "xxz-xyzw.hortorgames.com";
  const result = { target, dns: null, tcpTest: null, wsTest: null };

  // 1. DNS resolve
  try {
    const addrs = await new Promise((resolve, reject) =>
      dns.resolve4(target, (err, a) => (err ? reject(err) : resolve(a))),
    );
    result.dns = { ok: true, addresses: addrs };
  } catch (e) {
    result.dns = { ok: false, error: e.message };
  }

  // 2. Try WebSocket connect (5s timeout)
  const start = Date.now();
  try {
    await new Promise((resolve, reject) => {
      const ws = new WebSocket(`wss://${target}/agent?p=test&e=x&lang=chinese`);
      const timer = setTimeout(() => {
        ws.terminate();
        reject(new Error("connect timeout (5s)"));
      }, 5000);
      ws.on("open", () => {
        clearTimeout(timer);
        ws.close();
        resolve();
      });
      ws.on("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });
      ws.on("close", (code, reason) => {
        clearTimeout(timer);
        reject(new Error(`closed before open: code=${code} reason=${reason.toString()}`));
      });
    });
    result.wsTest = { ok: true, ms: Date.now() - start };
  } catch (e) {
    result.wsTest = { ok: false, ms: Date.now() - start, error: e.message };
  }

  res.json(result);
});

// Debug endpoint: use REAL token from Supabase, full GameClient flow
app.get("/api/debug/real-token", async (req, res) => {
  const result = { steps: [] };
  try {
    result.steps.push({ step: "1.fetch_token", msg: "开始从 Supabase 拉 token" });
    const { data: tokens, error } = await supabase
      .from("tokens")
      .select("*")
      .eq("enabled", true)
      .limit(1);
    if (error) throw new Error(`Supabase error: ${error.message}`);
    if (!tokens?.length) throw new Error("没有 enabled 的 token");
    const t = tokens[0];
    result.steps.push({ step: "1.fetch_token", ok: true, name: t.name, roleid: t.roleid });

    // 构造 tokenData + wsUrl（与 executeTask 完全一致）
    let tokenData, wsUrl = t.ws_url;
    if (typeof t.token === "string" && (t.token.startsWith("{") || t.token.startsWith("["))) {
      tokenData = JSON.parse(t.token);
    } else {
      const roleId = t.roleid ?? t.roleId;
      tokenData = { roleToken: t.token, roleId, sessId: t.sessid, connId: t.connid, isRestore: t.isrestore ?? 0 };
      if (!wsUrl) wsUrl = `wss://xxz-xyzw.hortorgames.com/agent?p=${encodeURIComponent(t.token)}&e=x&lang=chinese`;
    }
    tokenData.name = t.name;
    result.steps.push({ step: "2.build_url", wsUrl: wsUrl?.split("?")[0], wsUrlFull: wsUrl?.substring(0, 100), tokenDataKeys: Object.keys(tokenData) });

    const { GameClient } = await import("./lib/gameClient.js");
    const client = new GameClient(tokenData, wsUrl);
    result.steps.push({ step: "3.client_created" });

    result.steps.push({ step: "4.connect_start", timeoutMs: 15000 });
    const connectStart = Date.now();
    await client.connect(15000);
    result.steps.push({ step: "4.connect_ok", ms: Date.now() - connectStart });

    const roleInfo = await client.sendWithPromise("role_getroleinfo", {}, 8000);
    result.steps.push({ step: "5.role_info_ok", roleName: roleInfo?.roleName, level: roleInfo?.level });

    client.disconnect();
    result.steps.push({ step: "6.done", ok: true });
    res.json(result);
  } catch (e) {
    result.steps.push({ step: "FAIL", error: e.message, stack: e.stack?.split("\n").slice(0, 5).join(" | ") });
    res.status(500).json(result);
  }
});

// Every API route uses the same credentials; /health remains public.
app.use("/api", createApiKeyMiddleware());

app.get("/api/tokens", async (req, res) => {
  const { data, error } = await supabase
    .from("tokens")
    .select("*")
    .order("created_at");
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

app.post("/api/tokens", async (req, res) => {
  const { data, error } = await supabase
    .from("tokens")
    .insert(req.body)
    .select();
  if (error) return res.status(400).json({ error: error.message });
  res.json(data);
});

// 批量同步：按 roleid 就地更新，保留原有 id
// 不能"先删后插"：每次重建会换新 id，导致 cron_tasks.selected_tokens 里的旧 id 全部失效
app.post("/api/tokens/sync", async (req, res) => {
  const tokens = req.body;
  if (!Array.isArray(tokens)) {
    return res.status(400).json({ error: "body must be an array of tokens" });
  }
  if (tokens.length === 0) return res.json({ synced: 0, tokens: [] });

  const { data: existing, error: fetchError } = await supabase
    .from("tokens")
    .select("id, roleid");
  if (fetchError) return res.status(500).json({ error: fetchError.message });

  const roleIdToId = new Map(
    (existing || []).map((t) => [String(t.roleid), t.id]),
  );

  const saved = [];
  for (const token of tokens) {
    const existingId = roleIdToId.get(String(token.roleid));
    if (existingId) {
      const { data, error } = await supabase
        .from("tokens")
        .update(token)
        .eq("id", existingId)
        .select();
      if (error) return res.status(400).json({ error: error.message });
      if (data) saved.push(...data);
    } else {
      const { data, error } = await supabase
        .from("tokens")
        .insert(token)
        .select();
      if (error) return res.status(400).json({ error: error.message });
      if (data) {
        saved.push(...data);
        roleIdToId.set(String(token.roleid), data[0]?.id);
      }
    }
  }

  res.json({ synced: saved.length, tokens: saved });
});

app.delete("/api/tokens/:id", async (req, res) => {
  const { error } = await supabase
    .from("tokens")
    .delete()
    .eq("id", req.params.id);
  if (error) return res.status(400).json({ error: error.message });
  res.json({ ok: true });
});

app.get("/api/tasks", async (req, res) => {
  const { data, error } = await supabase
    .from("cron_tasks")
    .select("*")
    .order("created_at");
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

app.post("/api/tasks", async (req, res) => {
  const { data, error } = await supabase
    .from("cron_tasks")
    .insert(req.body)
    .select();
  if (error) return res.status(400).json({ error: error.message });
  if (data && data[0]) registerCron(data[0]);
  res.json(data);
});

app.patch("/api/tasks/:id", async (req, res) => {
  const { data, error } = await supabase
    .from("cron_tasks")
    .update(req.body)
    .eq("id", req.params.id)
    .select();
  if (error) return res.status(400).json({ error: error.message });
  await registerAllCrons();
  res.json(data);
});

app.delete("/api/tasks/:id", async (req, res) => {
  const { error } = await supabase
    .from("cron_tasks")
    .delete()
    .eq("id", req.params.id);
  if (error) return res.status(400).json({ error: error.message });
  await registerAllCrons();
  res.json({ ok: true });
});

app.post("/api/tasks/:id/run", async (req, res) => {
  const { data: task } = await supabase
    .from("cron_tasks")
    .select("*")
    .eq("id", req.params.id)
    .single();
  if (!task) return res.status(404).json({ error: "任务不存在" });
  executeTask(task).catch((err) =>
    addLog("ERROR", "api", `手动执行失败: ${err.message}`),
  );
  res.json({ status: "running", task: task.name });
});

app.get("/api/logs", (req, res) => {
  const limit = Math.min(Number.parseInt(req.query.limit) || 100, LOG_MAX);
  res.json(logs.slice(0, limit));
});

app.get("/api/logs/db", async (req, res) => {
  const limit = Math.min(Number.parseInt(req.query.limit) || 100, 500);
  const { data, error } = await supabase
    .from("task_logs")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

app.get("/api/task-definitions", (req, res) => {
  const list = Object.entries(TASK_DEFINITIONS).map(([key, val]) => ({
    key,
    name: val.name,
    commands: val.commands.map((c) => c.cmd),
  }));
  res.json(list);
});

const PORT = process.env.PORT || 3000;
init().then(() => {
  app.listen(PORT, () => {
    addLog("INFO", "server", `监听端口 ${PORT}`);
  });
});
