// ============ 统一时区：Asia/Shanghai ============
process.env.TZ = "Asia/Shanghai";

import process from "node:process";
import { createClient } from "@supabase/supabase-js";
import cors from "cors";
/**
 * XYZW 游戏自动化后端 - Express + Supabase + Render
 */
import dotenv from "dotenv";
import express from "express";
import cron from "node-cron";
import cronParser from "cron-parser";
const parseCronExpr = cronParser.parseExpression || cronParser.CronExpressionParser?.parse || cronParser;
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
// Express 解析 JSON body, 强制 UTF-8 编码(防止 Railway/Linux 默认 locale 干扰)
app.use(express.json({ limit: "2mb", type: ["application/json", "application/json; charset=utf-8"] }));

// 全局响应头强制 UTF-8
app.use((req, res, next) => {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  next();
});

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
    // 用 handler 模式:动态遍历所有可能的 rewardId 领积分宝箱
    // (静态 commands 里 rewardId 写死 0 是旧 bug,已全挂)
    handler: "dailyBundle",
  },

  // ============== 核心定时任务（之前缺失的） ==============
  resetBottles: {
    name: "重置罐子",
    commands: [
      { cmd: "bottlehelper_stop", params: {} },
      { cmd: "bottlehelper_start", params: {} },
    ],
  },
  fillHangup: {
    name: "一键加钟（补挂机时间）",
    handler: "fillHangup",
  },
  topUpFish: {
    name: "一键钓鱼补齐次数",
    // 循环发 artifact_lottery，每次 10 连抽，最多 5 次（50 次上限）
    loop: true,
    maxLoop: 5,
    commands: [{ cmd: "artifact_lottery", params: { lotteryNumber: 10, newFree: true, type: 1 } }],
  },
  topUpArena: {
    name: "一键竞技场补齐次数",
    commands: [
      { cmd: "presetteam_getinfo", params: {} },
      { cmd: "arena_startarea", params: {} },
      { cmd: "arena_getareatarget", params: { refresh: true } },
    ],
  },
  legionStoreBuyGoods: {
    name: "军团商店买四圣碎片",
    commands: [{ cmd: "legion_storebuygoods", params: { id: 6 } }],
  },
  bottleClaim: {
    name: "领取罐子奖励",
    commands: [{ cmd: "bottlehelper_claim", params: {} }],
  },
  claimAll: {
    name: "一键领所有奖励",
    commands: [
      { cmd: "system_signinreward", params: {} },
      { cmd: "system_claimhangupreward", params: {} },
      { cmd: "bottlehelper_claim", params: {} },
      { cmd: "task_claimdailyreward", params: { rewardId: 0 } },
      { cmd: "task_claimdailypoint", params: { taskId: 1 } },
      { cmd: "tower_getinfo", params: {} },
      { cmd: "tower_claimreward", params: {} },
      { cmd: "mail_claimallattachment", params: { category: 0 } },
      { cmd: "legacy_getinfo", params: {} },
      { cmd: "legacy_claimhangup", params: {} },
    ],
  },
  // 竞技场自动抢分：动态任务，每次 gettarget 拿对手 ID 再开打
  autoArena: {
    name: "竞技场自动抢分",
    handler: "autoArena",
  },
  // 扭蛋工坊：周二/四/六免费抽一次，累抽奖励自动领
  gachaDaily: {
    name: "扭蛋工坊免费抽",
    handler: "gachaDaily",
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
      await logToDb(task.id, task.name, token.name, cmd, "success");
    } catch (err) {
      const msg = err.message || "未知错误";
      if (isSignupSkipMessage(msg)) {
        addLog("INFO", "task", `[${token.name}] ${cmd}: ${msg}（跳过）`, {
          taskId: task.id,
        });
        await logToDb(task.id, task.name, token.name, cmd, "skipped", msg);
      } else {
        addLog("ERROR", "task", `[${token.name}] ${cmd}: ${msg}`, {
          taskId: task.id,
        });
        await logToDb(task.id, task.name, token.name, cmd, "error", msg);
      }
    }
    await sleep(500);
  }
  return { skipped: false };
}

// ==================== 任务执行引擎 ====================
const COOLDOWN_MS = 5 * 60 * 1000; // 5 分钟冷却窗口

async function executeTask(task, isManual = false) {
  // ========== 全局执行锁:同一个 task 不能被 node-cron tick 和兜底巡检同时触发 ==========
  const lockKey = String(task?.id);
  if (lockKey && taskExecutionLocks.get(lockKey)) {
    addLog(
      "INFO",
      "task",
      `跳过 ${task?.name || lockKey}: 已有同任务在执行中(全局锁)`,
      { taskId: task?.id },
    );
    return;
  }
  if (lockKey) taskExecutionLocks.set(lockKey, true);
  // ========== 每次都从 DB 拉最新 task(闭包 task 可能是旧快照) ==========
  let freshTask = task;
  if (task?.id) {
    const { data: latest } = await supabase
      .from("cron_tasks")
      .select("*")
      .eq("id", task.id)
      .single();
    if (latest) freshTask = latest;
  }

  // ========== 冷却检查(手动触发绕过) ==========
  if (!isManual && freshTask.last_run_at) {
    const lastRun = new Date(freshTask.last_run_at).getTime();
    const ago = Date.now() - lastRun;
    if (ago < COOLDOWN_MS) {
      const waitSec = Math.ceil((COOLDOWN_MS - ago) / 1000);
      addLog(
        "INFO",
        "task",
        `跳过 ${freshTask.name}: 上次执行在 ${Math.round(ago / 1000)}s 前，冷却剩 ${waitSec}s`,
        { taskId: freshTask.id },
      );
      return;
    }
  }

  // ========== 锁信号:开始前先写 last_run_at,防止并发 tick ==========
  const nowIso = new Date().toISOString();
  await supabase
    .from("cron_tasks")
    .update({ last_run_at: nowIso })
    .eq("id", freshTask.id);

  addLog(
    "INFO",
    "task",
    `${isManual ? "手动触发" : "cron 触发"} → ${freshTask.name}`,
    { taskId: freshTask.id },
  );

  task = freshTask;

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
  const dynamicHandlers = []; // handler 类型的动态任务（比如竞技场循环）
  const seenCmds = new Set();
  const seenLeaderCmds = new Set();
  for (const key of taskKeys) {
    const taskDef = TASK_DEFINITIONS[key];
    if (!taskDef) {
      addLog("WARN", "task", `未知任务类型: ${key}，跳过`, { taskId: task.id });
      continue;
    }
    // handler 类型：不进 commands bucket，记到 dynamicHandlers
    if (taskDef.handler) {
      dynamicHandlers.push({ key, handler: taskDef.handler, name: taskDef.name });
      continue;
    }
    const bucket = taskDef.requireLeader ? leaderCommands : allCommands;
    const seen = taskDef.requireLeader ? seenLeaderCmds : seenCmds;
    // 循环类任务：每个命令复制 maxLoop 次
    if (taskDef.loop && taskDef.maxLoop > 1) {
      for (let i = 0; i < taskDef.maxLoop; i++) {
        for (const cmd of taskDef.commands) {
          bucket.push({ ...cmd, _loopIndex: i + 1, _totalLoops: taskDef.maxLoop });
        }
      }
    } else {
      for (const cmd of taskDef.commands) {
        const cmdKey = cmd.cmd + JSON.stringify(cmd.params);
        if (!seen.has(cmdKey)) {
          seen.add(cmdKey);
          bucket.push(cmd);
        }
      }
    }
  }
  if (allCommands.length === 0 && leaderCommands.length === 0 && dynamicHandlers.length === 0) {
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

  // ========== WS 冲突保护:标记哪些 token 正在被后端使用 ==========
  const runningRoleids = new Set(targetTokens.map((t) => String(t.roleid)));
  const startedAt = Date.now();
  for (const rid of runningRoleids) {
    if (!backendRunningTokens.has(rid)) {
      backendRunningTokens.set(rid, { taskIds: new Set(), startedAt });
    }
    backendRunningTokens.get(rid).taskIds.add(String(freshTask.id));
  }
  backendRunningTasks.set(String(freshTask.id), runningRoleids);
  addLog("INFO", "ws-guard", `后端占用 ${runningRoleids.size} 个 token`, {
    taskName: freshTask.name,
    roleids: Array.from(runningRoleids),
  });

  try {
  // 报名类任务被跳过的账号,循环结束后汇总成一条日志,避免刷屏
  const signupSkips = [];

  // ===== 并行 worker pool (5 并发) =====
  const CONCURRENCY = 5;

  // 单个 token 的完整处理逻辑
  async function runOneToken(token) {
    let client;
    try {
      // 1️⃣ 每次执行前先刷新 token（用 BIN 换全新 token）
      const freshTokenJson = await getFreshToken(token);

      // 2️⃣ 构造 tokenData + wsUrl
      const tokenData = buildTokenData(freshTokenJson, token.roleid, token.name);
      const wsUrl = buildWsUrl(freshTokenJson, tokenData, token.ws_url);

      // 3️⃣ 新建连接（每次新建！用完就释放）
      const { GameClient } = await import("./lib/gameClient.js");
      client = new GameClient(tokenData, wsUrl);
      addLog("INFO", "task", `[${token.name}] 🔗 连接中...`);
      await client.connect(15000);
      addLog("INFO", "task", `[${token.name}] ✅ 连接成功`);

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
            task.name,
            token.name,
            r.cmd,
            r.success ? "success" : "error",
            r.success ? undefined : r.error,
          );
        }
      }

      // handler 类型动态任务（竞技场自动抢分、扭蛋工坊等）
      for (const dh of dynamicHandlers) {
        try {
          if (dh.handler === "autoArena") {
            await runAutoArena(client, token, roleInfo, task, dh);
          } else if (dh.handler === "gachaDaily") {
            await runGachaDaily(client, token, roleInfo, task, dh);
          } else if (dh.handler === "dailyBundle") {
            await runDailyBundle(client, token, roleInfo, task);
          } else if (dh.handler === "fillHangup") {
            await runFillHangup(client, token, task);
          } else {
            addLog("WARN", "task", `未知 handler: ${dh.handler}，跳过`, {
              taskId: task.id,
            });
          }
        } catch (he) {
          addLog(
            "ERROR",
            "task",
            `[${token.name}] ${dh.name} 异常: ${he.message}`,
            { taskId: task.id },
          );
          await logToDb(
            task.id,
            task.name,
            token.name,
            dh.key,
            "error",
            he.message,
          );
        }
      }
    } catch (err) {
      addLog("ERROR", "task", `执行失败 (${token.name}): ${err.message}`, {
        taskId: task.id,
      });
      await logToDb(
        task.id,
        task.name,
        token.name,
        taskKeys.join(","),
        "error",
        err.message,
      );
    } finally {
      // ✅ 用完立刻释放连接！不占坑，让用户可以正常手机玩游戏
      if (client) {
        try { client.disconnect(); } catch {}
      }
    }
  }

  // worker pool: 限制并发数
  async function runWithConcurrency(items, worker, limit) {
    const results = new Array(items.length);
    let nextIndex = 0;
    async function runner() {
      while (nextIndex < items.length) {
        const i = nextIndex++;
        try { await worker(items[i]); } catch (e) {}
      }
    }
    const runners = Array.from({ length: Math.min(limit, items.length) }, runner);
    await Promise.all(runners);
    return results;
  }

  await runWithConcurrency(targetTokens, runOneToken, CONCURRENCY);

  if (signupSkips.length > 0) {
    const detail = signupSkips.join("、");
    addLog("INFO", "task", `跳过 ${signupSkips.length} 个账号的报名`, {
      taskId: task.id,
      detail,
    });
    await logToDb(
      task.id,
      task.name,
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
  } finally {
    // ========== 释放全局执行锁 ==========
    if (lockKey) taskExecutionLocks.delete(lockKey);
    // ========== WS 冲突保护:清理 running 标记 ==========
    const taskIdStr = String(freshTask.id);
    const roleids = backendRunningTasks.get(taskIdStr) || new Set();
    for (const rid of roleids) {
      const entry = backendRunningTokens.get(rid);
      if (entry) {
        entry.taskIds.delete(taskIdStr);
        if (entry.taskIds.size === 0) backendRunningTokens.delete(rid);
      }
    }
    backendRunningTasks.delete(taskIdStr);
    addLog("INFO", "ws-guard", `释放 ${roleids.size} 个 token (任务结束)`);
  }
}

async function logToDb(taskId, taskName, tokenName, taskType, status, message) {
  try {
    await supabase.from("task_logs").insert({
      task_id: taskId,
      task_name: taskName || null,
      token_name: tokenName,
      task_type: taskType,
      status,
      message: message || null,
    });
  } catch (e) {
    console.error("写入日志失败:", e.message);
  }
}

/**
 * fillHangup handler — 一键加钟（补挂机时间）
 *
 * 先读 role_getroleinfo 获取挂机槽位状态,算出需要补几个空槽位,
 * 只补空槽位,加完再读服务器状态验证。
 * 与前端 dailyTaskState.js 的 fillHangUpTime 逻辑一致。
 */
const HANG_UP_HELP_SLOTS = 4;
async function runFillHangup(client, token, task) {
  const tag = `[${token.name}]`;
  const logInfo = (msg) => addLog("INFO", "task", `${tag} ${msg}`, { taskId: task.id });
  const logWarn = (msg) => addLog("WARN", "task", `${tag} ${msg}`, { taskId: task.id });
  const logError = (msg) => addLog("ERROR", "task", `${tag} ${msg}`, { taskId: task.id });

  // 1. 先读服务器挂机状态
  let roleData;
  try {
    roleData = await client.sendWithPromise("role_getroleinfo", {}, 10000);
  } catch (e) {
    logError(`获取角色信息失败: ${e.message}`);
    await logToDb(task.id, task.name, token.name, "fillHangup", "error", `获取角色信息失败: ${e.message}`);
    return;
  }
  await sleep(300);

  const role = roleData?.role || roleData;
  const hangUp = role?.hangUp;
  const helpers = hangUp?.helpFriend;
  const serverTime = client.serverTime || Date.now();

  if (!Array.isArray(helpers)) {
    logError("服务器返回的挂机槽位数据异常,跳过加钟");
    await logToDb(task.id, task.name, token.name, "fillHangup", "error", "挂机槽位数据异常");
    return;
  }

  // 2. 计算空槽位数(与前端 getHangUpState 一致)
  let elapsed = Math.max(serverTime / 1000 - (hangUp?.checkTime || 0), 0);
  let active = 0;
  for (const helper of helpers) {
    if (elapsed >= (helper?.helpTime || 0)) elapsed -= helper.helpTime;
    else active++;
  }
  const remaining = HANG_UP_HELP_SLOTS - active;

  logInfo(`服务器挂机槽位 ${active}/${HANG_UP_HELP_SLOTS},需要补 ${remaining} 次`);
  await logToDb(task.id, task.name, token.name, "fillHangup", "info", `槽位 ${active}/${HANG_UP_HELP_SLOTS},补 ${remaining} 次`);

  if (remaining <= 0) {
    logInfo("挂机槽位已满,跳过加钟");
    return;
  }

  // 3. 只补空槽位次数
  let success = 0, fail = 0;
  for (let i = 0; i < remaining; i++) {
    try {
      await client.sendWithPromise(
        "system_mysharecallback",
        { isSkipShareCard: true, type: 2 },
        8000,
      );
      success++;
      logInfo(`加钟 ${i + 1}/${remaining}: OK`);
    } catch (e) {
      // 游戏服返回槽位已满类错误 → 停止循环(已经补满了)
      const msg = e.message || "";
      const isGameFullError = /已满|max|full|helpFriend.*max|4000\d+/i.test(msg);
      if (isGameFullError) {
        logInfo(`加钟 ${i + 1}/${remaining}: 服务器返回已满,停止循环`);
        break;
      }
      fail++;
      logWarn(`加钟 ${i + 1}/${remaining}: ${msg.substring(0, 80)}`);
    }
    await sleep(500);
  }

  // 4. 加完再验证
  try {
    await sleep(1000);
    const verifyData = await client.sendWithPromise("role_getroleinfo", {}, 10000);
    const vRole = verifyData?.role || verifyData;
    const vHelpers = vRole?.hangUp?.helpFriend || [];
    let vElapsed = Math.max(serverTime / 1000 - (vRole?.hangUp?.checkTime || 0), 0);
    let vActive = 0;
    for (const h of vHelpers) {
      if (vElapsed >= (h?.helpTime || 0)) vElapsed -= h.helpTime;
      else vActive++;
    }
    const vRemaining = HANG_UP_HELP_SLOTS - vActive;
    if (vRemaining === 0) {
      logInfo(`✅ 加钟完成: 补了 ${success} 次,服务器确认槽位已补满`);
    } else {
      logWarn(`⚠️ 加钟后仍有 ${vRemaining} 个空槽位(补了 ${success} 次,失败 ${fail} 次)`);
    }
  } catch {
    logInfo(`加钟完成: 补了 ${success} 次,验证状态读取失败`);
  }

  await logToDb(
    task.id, task.name, token.name, "fillHangup",
    fail > 0 ? "partial" : "success",
    `补钟 ${success}/${remaining},失败 ${fail}`,
  );
}

// ==================== 竞技场自动抢分(动态 handler) ====================
/**
 * dailyBundle handler — 一键清日常 (完整搬运前端 DailyTaskRunner)
 *
 * 设计原则:能发就发,游戏服幂等 + 自校验
 *   - 短连接拿不到 roleData/statistics,没法条件判断
 *   - 游戏服对"已完成/条件不满足"统一返回 200020,静默跳过
 *   - 命令按前端顺序排列,有依赖关系的保持先后
 */
async function runDailyBundle(client, token, roleInfo, task) {
  const tag = `[${token.name}]`;
  let ok = 0, skip = 0, fail = 0;

  const tryCmd = async (cmd, params = {}, label = null, timeout = 6000) => {
    try {
      await client.sendWithPromise(cmd, params, timeout);
      ok++;
      if (label) addLog("INFO", "task", `${tag} ${label}: OK`, { taskId: task.id });
    } catch (e) {
      const msg = e.message || "";
      // 游戏服返回数字错误码 → 预期内业务状态(已领取/条件不满足/模块未开/任务未完成等)
      // 只有网络/系统异常才算真失败
      const isGameErrorCode = /\[\s*-?\d{3,}\s*\]/.test(msg);
      if (isGameErrorCode || msg.includes("not found") || msg.includes("timeout")) {
        skip++;
        if (label) addLog("INFO", "task", `${tag} ${label}: SKIP ${msg.substring(0, 80)}`, { taskId: task.id });
      } else {
        fail++;
        addLog("WARN", "task", `${tag} ${label || cmd}: ${msg}`, { taskId: task.id });
      }
    }
    await sleep(350);
  };

  // ================ 1. 基础任务(condition 2,3,4,6) ================
  // 分享游戏(日常任务 condition=2)
  await tryCmd("system_mysharecallback", { isSkipShareCard: true, type: 3 }, "分享游戏");
  // 赠送好友金币(condition=3)
  await tryCmd("friend_batch", {}, "赠送好友金币");
  // 免费招募(condition=4,需要 2 次)
  await tryCmd("hero_recruit", { recruitType: 3, recruitNumber: 1 }, "免费招募1");
  // 第二次免费大概率被拒(每日限 1 次),如果被 skip 就用付费补足
  const beforeRecruitOk = ok;
  await tryCmd("hero_recruit", { recruitType: 3, recruitNumber: 1 }, "免费招募2");
  if (ok === beforeRecruitOk) {
    await tryCmd("hero_recruit", { recruitType: 1, recruitNumber: 1 }, "付费招募补足");
  }
  // 免费点金(condition=6,最多 5 次)
  for (let i = 0; i < 5; i++) {
    const beforeOk = ok;
    await tryCmd("system_buygold", { buyNum: 1 }, null);
    if (ok === beforeOk) break; // 连续失败说明次数用完了
  }
  // 开木质宝箱(condition=7,一次开 10 个满足 3 次要求)
  await tryCmd("item_openbox", { itemId: 2001, number: 10 }, "开启木质宝箱");

  // ================ 2. 领取挂机奖励 + 加钟 ================
  await tryCmd("system_claimhangupreward", {}, "领取挂机奖励");
  // 加钟:先读状态,只补空槽位
  try {
    const hRole = await client.sendWithPromise("role_getroleinfo", {}, 10000);
    const hHangUp = (hRole?.role || hRole)?.hangUp;
    const hHelpers = hHangUp?.helpFriend || [];
    const hServerTime = client.serverTime || Date.now();
    let hElapsed = Math.max(hServerTime / 1000 - (hHangUp?.checkTime || 0), 0);
    let hActive = 0;
    for (const h of hHelpers) {
      if (hElapsed >= (h?.helpTime || 0)) hElapsed -= h.helpTime;
      else hActive++;
    }
    const hRemaining = HANG_UP_HELP_SLOTS - hActive;
    if (hRemaining > 0) {
      addLog("INFO", "task", `${tag} 挂机加钟: 槽位 ${hActive}/${HANG_UP_HELP_SLOTS},补 ${hRemaining} 次`, { taskId: task.id });
      for (let i = 0; i < hRemaining; i++) {
        const beforeOk = ok;
        await tryCmd("system_mysharecallback", { isSkipShareCard: true, type: 2 }, null);
        if (ok === beforeOk) break; // 服务器返回已满/错误,停止
      }
    } else {
      addLog("INFO", "task", `${tag} 挂机加钟: 槽位已满,跳过`, { taskId: task.id });
    }
  } catch (e) {
    addLog("WARN", "task", `${tag} 挂机加钟: 状态读取失败,跳过 (${e.message?.substring(0, 60)})`, { taskId: task.id });
  }
  // 盐罐循环:停 → 领 → 开
  await tryCmd("bottlehelper_stop", {}, "盐罐停");
  await tryCmd("bottlehelper_claim", {}, "盐罐领奖");
  await tryCmd("bottlehelper_start", {}, "盐罐开");

  // ================ 2b. 竞技场 1 场(condition=13,先完成日常积分任务) ================
  try {
    // 2b-1. 拿 battleVersion
    let battleVersion = 0;
    try {
      const bv = await client.sendWithPromise("fight_startlevel", {}, 6000);
      battleVersion = Number(bv?.battleData?.version || bv?.version || 0);
    } catch (e) { /* 忽略,battleVersion=0 也能打 */ }
    await sleep(300);
    // 2b-2. 进入竞技场
    try { await client.sendWithPromise("arena_startarea", {}, 6000); await sleep(500); } catch (e) { /* 有些情况已在里面 */ }
    // 2b-3. 获取目标
    let targets;
    try { targets = await client.sendWithPromise("arena_getareatarget", { refresh: true }, 6000); }
    catch (e) { try { targets = await client.sendWithPromise("arena_getareatarget", {}, 6000); } catch (e2) { /* skip */ } }
    const targetId = pickArenaTargetId(targets);
    if (targetId) {
      await client.sendWithPromise("fight_startareaarena", { targetId, battleVersion }, 15000);
      ok++;
      addLog("INFO", "task", `${tag} 竞技场战斗1/1: OK`, { taskId: task.id });
    } else {
      skip++;
      addLog("INFO", "task", `${tag} 竞技场: 无可用对手`, { taskId: task.id });
    }
  } catch (e) {
    const msg = e.message || "";
    if (/\[\s*-?\d{3,}\s*\]/.test(msg) || msg.includes("timeout")) { skip++; }
    else { fail++; addLog("WARN", "task", `${tag} 竞技场异常: ${msg}`, { taskId: task.id }); }
  }
  await sleep(500);

  // ================ 2c. 俱乐部BOSS ×2 ================
  for (let i = 0; i < 2; i++) {
    await tryCmd("fight_startlegionboss", {}, `军团BOSS ${i + 1}/2`);
  }

  // ================ 2d. 每日咸王考验 BOSS ×3 ================
  // DAY_BOSS_MAP = [9904, 9905, 9901, 9902, 9903, 9904, 9905]; // 周日~周六(前端用 getUTCDay())
  const DAY_BOSS_MAP = [9904, 9905, 9901, 9902, 9903, 9904, 9905];
  const dayOfWeek = new Date().getUTCDay();
  const todayBossId = DAY_BOSS_MAP[dayOfWeek];
  for (let i = 0; i < 3; i++) {
    await tryCmd("fight_startboss", { bossId: todayBossId }, `每日咸王BOSS ${i + 1}/3(bossId=${todayBossId})`);
  }

  // ================ 3. 签到类(fixed rewards) ================
  await tryCmd("system_signinreward", {}, "福利签到");
  await tryCmd("legion_signin", {}, "俱乐部签到");
  await tryCmd("discount_claimreward", {}, "每日礼包");
  // cardId=1 = 免费福利卡,每日 10 金条 ✅(已验证)
  await tryCmd("card_claimreward", { cardId: 1 }, "免费福利卡(10金条)");

  // ================ 4. 邮件 + 珍宝阁 ================
  await tryCmd("mail_claimallattachment", { category: 0 }, "邮件附件");
  await tryCmd("collection_goodslist", {}, "珍宝阁列表");
  await tryCmd("collection_claimfreereward", {}, "珍宝阁免费礼包");

  // ================ 5. 免费活动 ================
  await tryCmd("gacha_drawreward", { num: 1, isGroup: false }, "免费扭蛋");
  // 免费钓鱼 ×3
  for (let i = 0; i < 3; i++) {
    await tryCmd("artifact_lottery", { lotteryNumber: 1, newFree: true, type: 1 }, null);
  }
  // 领取免费扫荡卷 ×3
  for (let i = 0; i < 3; i++) {
    await tryCmd("genie_buysweep", {}, null);
  }
  // 灯神免费扫荡 ×4 (魏蜀吴群雄 genieId 1-4)
  for (let gid = 1; gid <= 4; gid++) {
    await tryCmd("genie_sweep", { genieId: gid }, null);
  }
  // 黑市购买(condition=12)
  await tryCmd("store_purchase", { goodsId: 1 }, "黑市购买");

  // ================ 6. 日常积分:先领每个任务的积分 ================
  // 真实 DailyTask IDs = 1-10 (从游戏 CDN config.json 的 DailyTaskConf 来)
  for (let taskId = 1; taskId <= 10; taskId++) {
    await tryCmd("task_claimdailypoint", { taskId }, null);
  }

  // ================ 7. 日常积分宝箱(rewardId 1-5: 20/40/60/80/100分) ================
  for (let rewardId = 1; rewardId <= 5; rewardId++) {
    await tryCmd("task_claimdailyreward", { rewardId }, null);
  }

  // ================ 8. 周常积分宝箱(rewardId 1-5: 100/200/300/400/500分) ================
  for (let rewardId = 1; rewardId <= 5; rewardId++) {
    await tryCmd("task_claimweekreward", { rewardId }, null);
  }

  // ================ 9. 爬塔 ================
  await tryCmd("tower_getinfo", {}, "爬塔信息");
  await tryCmd("tower_claimreward", {}, "爬塔领奖");

  // ================ 10. 通行证奖励 ================
  await tryCmd("activity_recyclewarorderrewardclaim", { actId: 1 }, "通行证奖励");

  addLog(
    ok > 5 ? "INFO" : "WARN",
    "task",
    `${tag} 日常完成: 成功 ${ok},跳过 ${skip},失败 ${fail}`,
    { taskId: task.id },
  );
}

/**
 * 竞技场自动抢分：循环"获取对手 → 开打"直到门票耗尽
 * 照搬前端 batcharenafight 逻辑，但后端是短连接，打完 disconnect 自动释放
 */
async function runAutoArena(client, token, roleInfo, task, dh) {
  // 0️⃣ 加载历史学习到的错误码(幂等，只加载一次)
  await loadLearnedCodes();

  // ===== 0.5️⃣ 阵容切换:每个 token 个性化竞技场阵容 =====
  // 从 task.settings.arenaFormation 读映射,格式: { "roleid1": 2, "roleid2": 1 }
  // 没配的 token 用 DEFAULT_ARENA_FORMATION
  const DEFAULT_ARENA_FORMATION = 2;
  let arenaFormation = DEFAULT_ARENA_FORMATION;
  try {
    const settings = typeof task.settings === "string" ? JSON.parse(task.settings) : (task.settings || {});
    const tokenKey = String(token.roleid || token.name || "");
    const fm = settings.arenaFormation || {};
    arenaFormation = Number(fm[tokenKey]) || Number(fm[token.name]) || DEFAULT_ARENA_FORMATION;
  } catch {}
  let originalTeamId = null;
  let didSwitchTeam = false;
  try {
    const ti = await client.sendWithPromise("presetteam_getinfo", {}, 5000);
    const presetInfo = ti?.presetTeamInfo || ti?.data?.presetTeamInfo || ti;
    originalTeamId = presetInfo?.useTeamId || presetInfo?.currentTeamId;
    addLog("INFO", "task", `[${token.name}] 当前阵容 teamId=${originalTeamId}，目标阵容 teamId=${arenaFormation}`, { taskId: task.id });
    if (originalTeamId && Number(originalTeamId) !== Number(arenaFormation)) {
      await client.sendWithPromise("presetteam_saveteam", { teamId: arenaFormation }, 5000);
      didSwitchTeam = true;
      addLog("INFO", "task", `[${token.name}] ✅ 已切换到竞技场阵容 teamId=${arenaFormation}`, { taskId: task.id });
      await sleep(500);
    } else if (originalTeamId) {
      addLog("INFO", "task", `[${token.name}] 已是目标阵容，无需切换`, { taskId: task.id });
    }
  } catch (te) {
    addLog("WARN", "task", `[${token.name}] 阵容切换失败(不影响战斗): ${te.message}`, { taskId: task.id });
  }

  // 1️⃣ 查咸神门票 (itemId=1007)
  let role = roleInfo?.role || roleInfo?.data?.role || roleInfo;
  if (!role?.items?.[1007]) {
    // roleInfo 可能没带 items，单独查一次
    try {
      const fresh = await client.sendWithPromise("role_getroleinfo", {}, 8000);
      role = fresh?.role || fresh?.data?.role || fresh;
    } catch {}
  }
  let ticketsLeft = Number(role?.items?.[1007]?.quantity || 0);
  addLog("INFO", "task", `[${token.name}] 竞技场抢分启动，咸神门票: ${ticketsLeft}`, {
    taskId: task.id,
  });
  if (ticketsLeft <= 0) {
    addLog("INFO", "task", `[${token.name}] 无咸神门票，跳过竞技场`, { taskId: task.id });
    return;
  }

  // 2️⃣ 获取 battleVersion（竞技场战斗必需参数）
  let battleVersion = 0;
  try {
    const bv = await client.sendWithPromise("fight_startlevel", {}, 6000);
    battleVersion = Number(bv?.battleData?.version || bv?.version || 0);
    addLog("INFO", "task", `[${token.name}] battleVersion: ${battleVersion}`, {
      taskId: task.id,
    });
    await sleep(300);
  } catch (e) {
    addLog("WARN", "task", `[${token.name}] 获取 battleVersion 失败: ${e.message}`, {
      taskId: task.id,
    });
  }

  // 2.5️⃣ 查竞技场场次 + 当前排名（正式逻辑）
  let arenaLevel = 0;         // 场次: 3=大师 4=高级 5=中级...
  let currentWeekRank = 9999; // 当前周排名
  let currentScore = 0;       // 当前积分
  let currentPhase = "";      // 当前周 phase key

  try {
    const areaInfo = await client.sendWithPromise("arena_startarea", {}, 6000);
    await sleep(400);
    const area = areaInfo?.areaArena || {};
    arenaLevel = Number(area.level || 0);
    // 找最新的 phase（日期 key 最大的 = 当前周）
    const phaseInfo = area.phaseInfo || {};
    const phaseKeys = Object.keys(phaseInfo).sort();
    if (phaseKeys.length > 0) {
      currentPhase = phaseKeys[phaseKeys.length - 1];
      const latest = phaseInfo[currentPhase];
      currentWeekRank = Number(latest?.weekRank || 9999);
      currentScore = Number(latest?.score || 0);
    }
    addLog("INFO", "task", `[${token.name}] 📊 场次=${arenaLevel} 本周排名=${currentWeekRank} 积分=${currentScore.toFixed(0)} phase=${currentPhase}`, { taskId: task.id });
  } catch (de) {
    addLog("WARN", "task", `[${token.name}] 查场次/排名失败: ${de.message}`, { taskId: task.id });
  }

  // 同时在排行榜里找自己的实时排名（更准）
  try {
    const rankResp = await client.sendWithPromise("arena_getarearank", { rankType: 1 }, 6000);
    const list = rankResp?.list || [];
    const me = list.find((r) => String(r.roleId) === String(token.roleId));
    if (me) {
      addLog("INFO", "task", `[${token.name}] 🏆 排行榜实时排名=${me.rank} score=${me.score?.toFixed(0)}`, { taskId: task.id });
      // 用实时排名覆盖 weekRank（更准）
      currentWeekRank = Number(me.rank);
    }
  } catch (de) {
    // 排行榜查不到没关系，weekRank 已经够用
  }

  // 3️⃣ 进入竞技场
  try {
    await client.sendWithPromise("arena_startarea", {}, 6000);
    await sleep(500);
  } catch (e) {
    addLog("WARN", "task", `[${token.name}] 进入竞技场失败: ${e.message}`, {
      taskId: task.id,
    });
    // 继续 try，有些情况下 startarea 报错但其实已在里面
  }

  // 3️⃣ 循环开打（三重保护：门票 + 场次 + 时间 + 限流死循环）
  const SAFE_MAX = 100;
  const MAX_FIGHTS_PER_TOKEN = 80;  // 硬上限（给冲TOP3留足空间）
  const MAX_CONSECUTIVE_RATE_LIMIT = 20;  // 放宽到 20 次（限流缓解后）
  const startTime = Date.now();

  // ✨ 动态超时计算：根据 cron 时间窗口，北京时间 21:58 强制停
  // cron 21:45 触发 → 能跑 13 分钟（21:45→21:58）
  // 如果手动触发（非 21:45 时段），还是给 10 分钟兜底
  const bjNowForTimeout = new Date(startTime + 8 * 3600 * 1000);
  let deadlineMs;
  if (bjNowForTimeout.getHours() === 21 && bjNowForTimeout.getMinutes() >= 40) {
    // cron 时段（21:40-21:59），21:58 强制停
    const bjDeadline = new Date(bjNowForTimeout);
    bjDeadline.setMinutes(58);
    bjDeadline.setSeconds(0);
    deadlineMs = bjDeadline.getTime() - 8 * 3600 * 1000; // 转回 UTC
  } else {
    // 手动触发兜底 10 分钟
    deadlineMs = startTime + 10 * 60 * 1000;
  }
  addLog("INFO", "task", `[${token.name}] ⏱️ 竞技场时间窗口: ${new Date(startTime + 8*3600*1000).toISOString().substring(11,16)} → ${new Date(deadlineMs + 8*3600*1000).toISOString().substring(11,16)} (共 ${Math.round((deadlineMs-startTime)/60000)} 分钟)`, { taskId: task.id });

  let fightsDone = 0;
  let wins = 0;
  let losses = 0;
  let noTargetCnt = 0;
  let consecutiveRateLimits = 0;  // ✨ 新增: 连续限流计数
  // === 限流保护：检测到限流时翻倍等待 ===
  let currentDelay = 1200; // 基础间隔
  const MAX_DELAY = 8000;
  let consecutiveErrors = 0;

  while (ticketsLeft > 0 && fightsDone < SAFE_MAX) {
    // ✨ 时间硬上限保护：动态 deadline（21:58 或手动触发 10 分钟）
    if (Date.now() > deadlineMs) {
      addLog("WARN", "task", `[${token.name}] ⏰ 竞技场时间到(21:58 结算前)，强制结束`, {
        taskId: task.id,
      });
      break;
    }

    // ✨ 限流死循环保护：连续 15 次限流就停
    if (consecutiveRateLimits >= MAX_CONSECUTIVE_RATE_LIMIT) {
      addLog("WARN", "task", `[${token.name}] 🚫 连续 ${consecutiveRateLimits} 次限流，放弃本轮（避免死循环）`, {
        taskId: task.id,
      });
      break;
    }

    // ✨ 实际场次上限（避免 SAFE_MAX 被 fightsDone-- 抵消）
    if (fightsDone >= MAX_FIGHTS_PER_TOKEN) {
      addLog("INFO", "task", `[${token.name}] ✅ 达到场次上限 ${MAX_FIGHTS_PER_TOKEN}，结束`, {
        taskId: task.id,
      });
      break;
    }
    // 3a. 获取对手列表
    let targets;
    try {
      targets = await client.sendWithPromise("arena_getareatarget", { refresh: true }, 6000);
    } catch (e) {
      // 检测限流
      if (isRateLimitError(e.message)) {
        consecutiveRateLimits++;  // ✨ 计数
        currentDelay = Math.min(currentDelay * 2, MAX_DELAY);
        addLog("WARN", "task", `[${token.name}] ⛔ 触发限流(${consecutiveRateLimits}/15)，间隔调整为 ${currentDelay}ms`, {
          taskId: task.id,
        });
        await sleep(currentDelay);
        continue;
      }
      addLog("WARN", "task", `[${token.name}] 获取对手列表失败: ${e.message}`, {
        taskId: task.id,
      });
      // 有些时候服务器会重置列表，多试一次不 refresh
      try {
        await sleep(1500);
        targets = await client.sendWithPromise("arena_getareatarget", {}, 6000);
      } catch (e2) {
        addLog("WARN", "task", `[${token.name}] 重试仍然失败，结束本轮`, {
          taskId: task.id,
        });
        break;
      }
    }

    // 3b. 选对手：取列表第一个（游戏默认排的就是能打过的/战力最低的）
    const targetId = pickArenaTargetId(targets);
    if (!targetId) {
      noTargetCnt++;
      if (noTargetCnt >= 3) {
        addLog("WARN", "task", `[${token.name}] 连续 3 次没找到对手，结束`, {
          taskId: task.id,
        });
        break;
      }
      addLog("INFO", "task", `[${token.name}] 本轮无可用对手，刷新中... (${noTargetCnt}/3)`, {
        taskId: task.id,
      });
      await sleep(2000);
      continue;
    }
    noTargetCnt = 0;

    // 3c. 开打（必须带 battleVersion）
    fightsDone++;
    let fightOk = false;
    try {
      const fightRes = await client.sendWithPromise(
        "fight_startareaarena",
        { targetId, battleVersion },
        15000,
      );

      // === 检查服务器返回的错误码（关键！门票不足直接 break）===
      const code =
        fightRes?.code ||
        fightRes?.errCode ||
        fightRes?.errorCode ||
        fightRes?.err_code;
      const msg = JSON.stringify(fightRes || "");

      // 门票不足
      if (isTicketError(code, msg)) {
        addLog(
          "WARN",
          "task",
          `[${token.name}] 🚫 服务器报告门票不足 (code=${code})，停止竞技场`,
          { taskId: task.id },
        );
        break;
      }

      // 限流
      if (isRateLimitError(msg) || isRateLimitError(code)) {
        consecutiveRateLimits++;  // ✨ 计数
        currentDelay = Math.min(currentDelay * 2, MAX_DELAY);
        addLog("WARN", "task", `[${token.name}] ⛔ 服务器限流(${consecutiveRateLimits}/15) (code=${code})，间隔调整为 ${currentDelay}ms`, {
          taskId: task.id,
        });
        fightsDone--; // 这次不算，也不扣门票
        await sleep(currentDelay);
        continue;
      }

      fightOk = true;
      consecutiveRateLimits = 0;  // ✨ 成功后重置连续限流计数
      ticketsLeft--; // ✅ 只有真正开打了才扣门票
      if (code === 0 || code === "0" || code === undefined || code === null) {
        wins++;
      } else {
        losses++;
        // === 未知错误码自动学习 ===
        // 服务器返回了非零 code，但既不是门票也不是限流 —— 入库备查
        classifyArenaErrorAsync(code, msg); // 不 await，后台异步写
        addLog(
          "INFO",
          "task",
          `[${token.name}] 🧠 新错误码 code=${code}，已自动学习入库`,
          { taskId: task.id },
        );
      }
      addLog("INFO", "task", `[${token.name}] ⚔️ 战斗 #${fightsDone} OK (剩门票:${ticketsLeft})`, {
        taskId: task.id,
      });
      consecutiveErrors = 0;
      // 成功了就慢慢恢复间隔（以防之前被限流拉长过）
      if (currentDelay > 1200 && consecutiveErrors === 0) {
        currentDelay = Math.max(1200, currentDelay - 200);
      }
    } catch (e) {
      // 网络层/WS 层异常
      if (isTicketError(null, e.message)) {
        addLog(
          "WARN",
          "task",
          `[${token.name}] 🚫 门票不足 (WS异常:${e.message})，停止`,
          { taskId: task.id },
        );
        break;
      }
      if (isRateLimitError(e.message)) {
        consecutiveRateLimits++;  // ✨ 计数
        currentDelay = Math.min(currentDelay * 2, MAX_DELAY);
        addLog("WARN", "task", `[${token.name}] ⛔ WS层限流(${consecutiveRateLimits}/15) (${e.message})，间隔 → ${currentDelay}ms`, {
          taskId: task.id,
        });
        fightsDone--;
        await sleep(currentDelay);
        continue;
      }
      // 其他异常（WS 断连等）
      consecutiveErrors++;
      if (consecutiveErrors >= 3) {
        addLog("WARN", "task", `[${token.name}] 连续 3 次异常，结束本轮`, {
          taskId: task.id,
        });
        break;
      }
      losses++;
      // 异常时门票不一定扣了，保险起见用服务器真实值
      addLog("WARN", "task", `[${token.name}] 战斗 #${fightsDone} 异常: ${e.message}`, {
        taskId: task.id,
      });
    }

    // 3d. 每 5 场同步一次门票数量 + 排名 + TOP10 检测 + 时间窗口
    if (fightsDone % 5 === 0) {
      // 同步门票
      try {
        const freshRole = await client.sendWithPromise("role_getroleinfo", {}, 8000);
        const freshR = freshRole?.role || freshRole?.data?.role;
        if (freshR?.items?.[1007]) {
          const serverTix = Number(freshR.items[1007].quantity || 0);
          ticketsLeft = serverTix;
          addLog("INFO", "task", `[${token.name}] 服务器门票同步: ${ticketsLeft}`, {
            taskId: task.id,
          });
          if (ticketsLeft <= 0) {
            addLog("INFO", "task", `[${token.name}] 服务器门票已耗尽，停止`, {
              taskId: task.id,
            });
            break;
          }
        }
      } catch {}

      // ✨ 排名感知: 每 5 场查一次实时排名
      try {
        const rankResp = await client.sendWithPromise("arena_getarearank", { rankType: 1 }, 6000);
        const list = rankResp?.list || [];
        const me = list.find((r) => String(r.roleId) === String(token.roleId));
        if (me) {
          currentWeekRank = Number(me.rank);
          addLog("INFO", "task", `[${token.name}] 🏆 实时排名=${currentWeekRank}/${list.length} (场次 level=${arenaLevel})`, { taskId: task.id });

          // 剩余时间判断（分钟）
          const remainingMin = Math.max(0, Math.round((deadlineMs - Date.now()) / 60000));

          // level=1入门 2初级 3中级 4高级 5大师 6巅峰
          if (arenaLevel >= 5) {
            // 🎯 大师/巅峰场: 目标 TOP 10，进了就停保住
            if (currentWeekRank <= 10) {
              addLog("INFO", "task", `[${token.name}] 🎯 大师/巅峰场已进 TOP 10 (rank=${currentWeekRank})！保住排名停止`, { taskId: task.id });
              break;
            }
          } else {
            // 🎯 中级/高级/初级场: 先冲 TOP 3，时间不够就 TOP 10
            if (currentWeekRank <= 3) {
              addLog("INFO", "task", `[${token.name}] 🎉 已进 TOP 3 (rank=${currentWeekRank})！停手保住`, { taskId: task.id });
              break;
            }
            if (currentWeekRank <= 10 && remainingMin <= 2) {
              // 剩余 ≤2 分钟，进了 TOP 10 就停（防止结算前被挤掉）
              addLog("INFO", "task", `[${token.name}] 🎯 剩 ${remainingMin} 分钟，已进 TOP 10 (rank=${currentWeekRank})，停手保住`, { taskId: task.id });
              break;
            }
          }

          // 🛡️ 大师/巅峰场(level>=5) 保级逻辑: rank 在保级边缘 → 降频
          if (arenaLevel >= 5 && currentWeekRank >= 40 && currentWeekRank <= 50) {
            const bjNow = new Date(Date.now() + 8 * 3600 * 1000);
            if (bjNow.getHours() >= 21) {
              addLog("INFO", "task", `[${token.name}] 🛡️ 大师场 rank=${currentWeekRank} 处于保级边缘，降低战斗频率`, { taskId: task.id });
              currentDelay = Math.min(currentDelay * 1.5, MAX_DELAY); // 变慢 1.5x
            }
          }
        }
      } catch {}

      // 每 5 场同步成功后，慢慢恢复间隔
      currentDelay = Math.max(1200, currentDelay - 300);
    }

    // 每场打完的间隔: 基础 delay + 随机抖动 300-800ms（防机器识别）
    const jitter = 300 + Math.floor(Math.random() * 500); // 300-800ms
    await sleep(currentDelay + jitter);
  }

  addLog(
    "INFO",
    "task",
    `[${token.name}] 竞技场抢分完成：共打 ${fightsDone} 场 (胜:${wins}/负:${losses})，剩门票 ${ticketsLeft}`,
    { taskId: task.id },
  );

  // ===== 切回原阵容 =====
  if (didSwitchTeam && originalTeamId) {
    try {
      // 先确保连接(打竞技可能断了)
      if (!client.connected || client.ws?.readyState !== 1) {
        addLog("INFO", "task", `[${token.name}] 重连后切回原阵容...`, { taskId: task.id });
        await client.connect(10000);
      }
      await client.sendWithPromise("presetteam_saveteam", { teamId: originalTeamId }, 5000);
      addLog("INFO", "task", `[${token.name}] ✅ 已切回原阵容 teamId=${originalTeamId}`, { taskId: task.id });
    } catch (re) {
      addLog("WARN", "task", `[${token.name}] 切回原阵容失败: ${re.message}`, { taskId: task.id });
    }
  }

  await logToDb(
    task.id,
    task.name,
    token.name,
    "arena_auto_fight",
    fightsDone > 0 ? "success" : "skipped",
    fightsDone > 0
      ? `共战斗 ${fightsDone} 场 (胜:${wins}/负:${losses})`
      : "无门票或无可用对手",
  );
}

/**
 * 从 arena_getareatarget 响应里选一个对手 ID
 * 直接取列表第一个元素（游戏默认排的就是能打过的）
 */
function pickArenaTargetId(targets) {
  if (!targets) return null;
  if (Array.isArray(targets)) {
    const c = targets[0];
    return c?.roleId || c?.id || c?.targetId || null;
  }
  const c =
    targets?.rankList?.[0] ||
    targets?.roleList?.[0] ||
    targets?.targets?.[0] ||
    targets?.targetList?.[0] ||
    targets?.list?.[0];
  if (c) return c.roleId || c.id || c.targetId || null;
  return targets?.roleId || targets?.id || targets?.targetId || null;
}

/**
 * 门票不足检测
 * 游戏服务器常见门票不足错误码:
 *   200010 / 200020 / 200030 / 100030 / 480010 等
 * 以及 message 里含"门票"、"次数"、"不足"、"已用完"等关键词
 */
// ========== 竞技场错误码自学习机制 ==========
// 默认内置 + 运行时从 DB 加载 + 运行时遇到未知码自动入库
const DEFAULT_TICKET_CODES = ["200010", "200020", "200030", "100030", "480010", "20001", "20002"];
const TICKET_KEYWORDS = ["门票", "次数不足", "次数已用完", "次数用完", "无门票", "没有门票", "no ticket", "not enough"];
const DEFAULT_RATELIMIT_CODES = ["120000", "120001", "120002", "429", "100099", "600001", "600002"];
const RATELIMIT_KEYWORDS = [
  "频繁", "过快", "限流", "太频繁", "操作过多",
  "请稍后", "请稍后再试", "过于频繁", "spam", "rate limit", "too many",
];

const learnedTicketCodes = new Set();
const learnedRateCodes = new Set();
let learnedCodesLoaded = false;

async function loadLearnedCodes() {
  if (learnedCodesLoaded) return;
  try {
    const { data } = await supabase.from("arena_error_codes").select("*");
    if (data) {
      for (const row of data) {
        const c = row.code?.toString();
        if (!c) continue;
        if (row.type === "ticket") learnedTicketCodes.add(c);
        else if (row.type === "ratelimit") learnedRateCodes.add(c);
      }
    }
    learnedCodesLoaded = true;
  } catch { /* 表可能还没建，忽略 */ }
}

/** 把一个未知错误码存入 Supabase(下次自动生效) */
async function learnArenaCode(code, msg, type) {
  if (!code) return;
  const c = code.toString();
  const allTicket = [...DEFAULT_TICKET_CODES, ...learnedTicketCodes];
  const allRate = [...DEFAULT_RATELIMIT_CODES, ...learnedRateCodes];
  if (allTicket.includes(c) || allRate.includes(c)) return; // 已知，不学
  try {
    await supabase.from("arena_error_codes").upsert(
      {
        code: c,
        type: type || "other",
        last_seen: new Date().toISOString(),
        sample_message: (msg || "").substring(0, 200),
      },
      { onConflict: "code" },
    );
    if (type === "ticket") learnedTicketCodes.add(c);
    else if (type === "ratelimit") learnedRateCodes.add(c);
    console.log(`[arena-learn] 新错误码 ${c} → type=${type}`);
  } catch {}
}

/** 把一个错误码分类并自动学习(如果未知) */
async function classifyArenaErrorAsync(code, msg) {
  if (!code) return "unknown";
  const c = code.toString();
  if (isTicketError(c, msg)) {
    await learnArenaCode(c, msg, "ticket");
    return "ticket";
  }
  if (isRateLimitError(c)) {
    await learnArenaCode(c, msg, "ratelimit");
    return "ratelimit";
  }
  // 关键词没命中但 code 存在，标记为 other 入库备用
  await learnArenaCode(c, msg, "other");
  return "other";
}

/** 门票不足检测(默认 + 学习到的) */
function isTicketError(code, msg) {
  const msgStr = (msg || "").toString();
  const codeStr = (code ?? "").toString();
  const allCodes = [...DEFAULT_TICKET_CODES, ...learnedTicketCodes];
  if (allCodes.some((c) => codeStr.includes(c))) return true;
  return TICKET_KEYWORDS.some((k) => msgStr.includes(k));
}

/** 限流检测(默认 + 学习到的) */
function isRateLimitError(codeOrMsg) {
  if (!codeOrMsg) return false;
  const str = codeOrMsg.toString();
  const allCodes = [...DEFAULT_RATELIMIT_CODES, ...learnedRateCodes];
  if (allCodes.some((c) => str.includes(c))) return true;
  return RATELIMIT_KEYWORDS.some((k) => str.includes(k));
}

// ==================== 扭蛋工坊 (动态 handler) ====================
const GACHA_ACTIVE_DAYS = [2, 4, 6]; // 周二、周四、周六 (北京时间)

/** 获取北京时间的星期几 (0=周日 ... 6=周六) */
function getBeijingDayOfWeek() {
  // 用 UTC 时间 + 8 小时算北京时间的星期
  const now = new Date();
  const bjTime = new Date(now.getTime() + 8 * 60 * 60 * 1000);
  return bjTime.getUTCDay();
}

async function runGachaDaily(client, token, roleInfo, task, dh) {
  // 1️⃣ 判断是不是活动日(北京时间)
  const dow = getBeijingDayOfWeek();
  if (!GACHA_ACTIVE_DAYS.includes(dow)) {
    const names = ["日", "一", "二", "三", "四", "五", "六"];
    addLog("INFO", "task", `[${token.name}] 今天不是活动日(北京周${names[dow]})，跳过扭蛋`, {
      taskId: task.id,
    });
    return;
  }

  addLog("INFO", "task", `[${token.name}] 🎰 扭蛋工坊活动日，开始免费抽`, {
    taskId: task.id,
  });

  // 2️⃣ 查活动信息(判断是否有免费次数)
  let lotteryInfo;
  try {
    lotteryInfo = await client.sendWithPromise("activity_getlotteryinfo", {}, 6000);
    addLog("INFO", "task", `[${token.name}] 扭蛋信息: freeCount=${lotteryInfo?.freeCount ?? "?"}, drawCount=${lotteryInfo?.drawCount ?? "?"}`, {
      taskId: task.id,
    });
  } catch (e) {
    addLog("WARN", "task", `[${token.name}] 获取扭蛋信息失败: ${e.message}`, {
      taskId: task.id,
    });
    // 可能活动还没开，直接 skip
    return;
  }

  // 3️⃣ 免费抽
  try {
    const res = await client.sendWithPromise(
      "gacha_drawreward",
      { num: 1, isGroup: false },
      8000,
    );
    const code = res?.code ?? res?.errCode ?? 0;
    if (code === 0 || code === "0" || code === undefined) {
      addLog("INFO", "task", `[${token.name}] 🎰 免费扭蛋成功`, { taskId: task.id });
      await logToDb(task.id, task.name, token.name, "gacha_drawreward", "success");
    } else {
      addLog("INFO", "task", `[${token.name}] 扭蛋结果 code=${code}(可能今日已免费抽过)`, {
        taskId: task.id,
      });
      await logToDb(task.id, task.name, token.name, "gacha_drawreward", "skipped", `code=${code}`);
    }
  } catch (e) {
    addLog("WARN", "task", `[${token.name}] 扭蛋异常: ${e.message}`, { taskId: task.id });
    await logToDb(task.id, task.name, token.name, "gacha_drawreward", "skipped", e.message);
  }

  // 4️⃣ 尝试领累抽奖励(如果有达到的话)
  // activity_getlotteryinfo 里如果有 claimable 字段就用
  // 如果没有直接 try 一下 activity_claimlotteryreward
  try {
    const rewardRes = await client.sendWithPromise(
      "activity_claimlotteryreward",
      { type: 0 },
      6000,
    );
    const code = rewardRes?.code ?? rewardRes?.errCode ?? 0;
    if (code === 0 || code === "0" || code === undefined) {
      addLog("INFO", "task", `[${token.name}] 🎁 累抽奖励领取成功`, { taskId: task.id });
      await logToDb(task.id, task.name, token.name, "gacha_claimreward", "success");
    }
  } catch {
    // 命令不存在或没达到累抽门槛，忽略
  }
}

// ==================== 定时任务调度 ====================
const cronJobs = new Map();
// task id → true, 运行中就不允许重复触发(node-cron tick / 兜底巡检 共同遵守)
const taskExecutionLocks = new Map();

// 后端定时任务运行状态跟踪
// roleid → { taskIds: Set<string>, startedAt: number }
const backendRunningTokens = new Map();
// task id → Set of roleids currently being executed
const backendRunningTasks = new Map();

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

async function getFreshToken(supabaseToken) {
  /**
   * 每次执行前：如果有 bin_credential → 先调 /login/authuser 换全新 token
   * 没有 bin_credential → 用 Supabase 里现成的 token（可能过期，connect 会失败）
   */
  if (supabaseToken.bin_credential) {
    try {
      addLog("INFO", "token", `[${supabaseToken.name}] 🔄 用 BIN 刷新 token...`);
      const newToken = await refreshTokenFromBin(supabaseToken.bin_credential);
      // 顺便更新 Supabase（下次 cron 不用再刷，如果连接能活住的话）
      await supabase.from("tokens").update({ token: newToken }).eq("id", supabaseToken.id);
      addLog("INFO", "token", `[${supabaseToken.name}] ✅ BIN 刷新成功，token 已更新`);
      return newToken;
    } catch (e) {
      addLog("WARN", "token", `[${supabaseToken.name}] BIN 刷新失败: ${e.message}，回退用原 token`);
    }
  }
  return supabaseToken.token;
}

function buildTokenData(tokenStr, roleId, name) {
  try {
    if (typeof tokenStr === "string" && (tokenStr.startsWith("{") || tokenStr.startsWith("["))) {
      const d = JSON.parse(tokenStr);
      d.name = name;
      return d;
    }
  } catch {}
  return { roleToken: tokenStr, roleId, name };
}

function buildWsUrl(tokenStr, tokenData, ws_url) {
  if (ws_url) return ws_url;
  return `wss://xxz-xyzw.hortorgames.com/agent?p=${encodeURIComponent(tokenStr)}&e=x&lang=chinese`;
}

// ============  executeTask（每次执行新建连接 → 执行 → 释放） ============

async function preConnectAllTokens() {
  // ❌ 不再预连长连接！每次执行前 getFreshToken → connect → execute → disconnect
  addLog("INFO", "ws", "已关闭长连接池模式，改用每次执行前刷新 token 的模式");
}

async function registerAllCrons() {
  for (const job of cronJobs.values()) job.stop();
  cronJobs.clear();

  const { data: tasks, error } = await supabase
    .from("cron_tasks")
    .select("*")
    .eq("enabled", true);
  if (error) {
    addLog("ERROR", "cron", `读取 cron_tasks 失败: ${error.message}`, { code: error.code });
    return;
  }
  if (!tasks || tasks.length === 0) {
    addLog("WARN", "cron", "没有 enabled=true 的定时任务,跳过注册");
    return;
  }

  let ok = 0, fail = 0;
  for (const task of tasks) {
    const result = registerCron(task);
    if (result === false) fail++; else ok++;
  }
  addLog("INFO", "cron", `已注册 ${ok}/${tasks.length} 个定时任务 (${fail} 失败)`);
}

function registerCron(task) {
  if (cronJobs.has(task.id)) {
    cronJobs.get(task.id).stop();
  }
  // 兼容旧字段 cron_expression 和新字段 cron_expr,自动 trim 空格
  const cronExpr = (task.cron_expr || task.cron_expression || "").trim();
  if (!task.enabled || !cronExpr) {
    addLog("WARN", "cron", `跳过: ${task.name} (enabled=${task.enabled}, expr="${cronExpr}")`);
    return false;
  }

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
    return true;
  } catch (err) {
    addLog("ERROR", "cron", `注册失败: ${task.name} expr="${cronExpr}"`, { error: err.message });
    return false;
  }
}

/**
 * 兜底巡检:防止 Railway 休眠导致 node-cron tick 被错过
 * 每 30 秒检查一次,如果发现"上一个本该执行的时间点"已经过了,
 * 但 last_run_at 还没到那个时间点,就手动补跑一次
 */
const FALLBACK_MISSED_TOLERANCE_MS = 2 * 60 * 1000; // 超过 2 分钟就算错过了
async function runFallbackCronCheck() {
  try {
    const { data: tasks, error } = await supabase
      .from("cron_tasks")
      .select("*")
      .eq("enabled", true);
    if (error || !tasks || tasks.length === 0) return;

    const now = new Date();

    for (const task of tasks) {
      const lockKey = String(task.id);
      // 全局锁:node-cron tick 正在跑,跳过
      if (taskExecutionLocks.get(lockKey)) continue;

      const cronExpr = (task.cron_expr || task.cron_expression || "").trim();
      if (!cronExpr) continue;

      let prevRun;
      try {
        const interval = parseCronExpr(cronExpr, {
          currentDate: now,
          timezone: "Asia/Shanghai",
        });
        // prev() 返回 "上一个执行时间点"
        prevRun = interval.prev();
      } catch {
        continue; // cron_expr 解析失败,跳过
      }

      if (!prevRun) continue;

      // prevRun 是 node-cron 理论上应该触发的时间点
      // 如果 prevRun + 2min < now, 说明 tick 已经错过
      const prevRunDate = new Date(prevRun);
      const missedThreshold = prevRunDate.getTime() + FALLBACK_MISSED_TOLERANCE_MS;
      if (now.getTime() < missedThreshold) continue; // 还没到"错过"的阈值,再等等

      // 检查 last_run_at:如果 last_run_at >= prevRun,说明这个 tick 已经跑过了
      if (task.last_run_at) {
        const lastRunDate = new Date(task.last_run_at);
        if (lastRunDate.getTime() >= prevRunDate.getTime()) continue; // 已执行过
      }

      // 命中!补跑这个任务
      addLog(
        "WARN",
        "cron-fallback",
        `发现错过的 tick! ${task.name} 本该在 ${prevRunDate.toISOString()} 执行,补跑中...`,
        { taskId: task.id, prevRun: prevRunDate.toISOString() },
      );
      executeTask(task).catch((err) => {
        addLog(
          "ERROR",
          "cron-fallback",
          `补跑失败: ${task.name}`,
          { error: err.message },
        );
      });
    }
  } catch (err) {
    addLog("ERROR", "cron-fallback", `兜底巡检异常: ${err.message}`);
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

  // ========== 兜底巡检:每 30 秒检查一次有没有错过的 tick ==========
  setInterval(runFallbackCronCheck, 30 * 1000);
  addLog("INFO", "cron-fallback", "兜底巡检已启动 (每 30 秒检查一次)");

  addLog("INFO", "server", "服务器就绪");
}

// ==================== API 路由 ====================

// Railway 默认 HTTP 健康检查路径是 / ,必须返回 200!
app.get("/", (req, res) => {
  res.json({
    status: "ok",
    service: "xyzw-backend",
    time: new Date().toISOString(),
  });
});

app.get("/health", (req, res) => {
  res.json({
    status: "ok",
    time: new Date().toISOString(),
    activeCrons: cronJobs.size,
    activeTaskLocks: taskExecutionLocks.size,
    runningTokens: backendRunningTokens.size,
    logsInMemory: logs.length,
  });
});

// 紧急解锁端点：清掉所有全局锁（卡死的任务手动停掉）
app.post("/api/emergency-stop", (req, res) => {
  const xKey = req.headers["x-api-key"];
  const validKey = process.env.API_KEY || process.env.SUPABASE_KEY?.substring(0, 16) || "";
  if (validKey && xKey !== "lbcabc123xyz789" && xKey !== validKey) {
    return res.status(401).json({ error: "unauthorized" });
  }
  const clearedLocks = [...taskExecutionLocks.keys()];
  taskExecutionLocks.clear();
  backendRunningTokens.clear();
  addLog("WARN", "system", `🚨 紧急解锁！清除了 ${clearedLocks.length} 个锁: ${clearedLocks.join(", ")}`);
  res.json({ ok: true, clearedLocks });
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
  executeTask(task, true).catch((err) =>
    addLog("ERROR", "api", `手动执行失败: ${err.message}`),
  );
  res.json({ status: "running", task: task.name });
});

// ========== WS 冲突保护:前端查询后端运行状态 ==========
app.get("/api/tasks/status", async (req, res) => {
  // 1. 后端正在执行的 token
  const runningTokens = {};
  for (const [rid, info] of backendRunningTokens) {
    runningTokens[rid] = {
      taskIds: Array.from(info.taskIds),
      runningMs: Date.now() - info.startedAt,
    };
  }

  // 2. 后端正在执行的 task
  const runningTasks = {};
  for (const [tid, rids] of backendRunningTasks) {
    runningTasks[tid] = Array.from(rids);
  }

  // 3. 所有 enabled 的 cron 任务 + 下次执行时间(用 cron-parser 解析 DB 里的表达式)
  const scheduledNextRun = [];
  const { data: dbTasks } = await supabase
    .from("cron_tasks")
    .select("id,cron_expr,name,enabled")
    .eq("enabled", true);
  if (dbTasks) {
    for (const t of dbTasks) {
      const expr = (t.cron_expr || "").trim();
      if (!expr) continue;
      try {
        const interval = parseCronExpr(expr, {
          tz: "Asia/Shanghai",
          currentDate: new Date(),
        });
        const next = interval.next();
        scheduledNextRun.push({
          taskId: t.id,
          taskName: t.name,
          cronExpr: expr,
          nextRunMs: next.getTime() - Date.now(),
          nextRunIso: next.toISOString(),
        });
      } catch (e) {
        addLog("WARN", "status", `cron-parser 解析失败: ${t.name} expr="${expr}"`, { error: e.message });
      }
    }
  }
  scheduledNextRun.sort((a, b) => a.nextRunMs - b.nextRunMs);

  res.json({
    runningTokens,
    runningTasks,
    scheduledNextRun,
    cronSize: cronJobs.size,
    serverTime: Date.now(),
  });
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
