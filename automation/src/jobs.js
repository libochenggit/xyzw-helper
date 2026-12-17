/**
 * 托管活动目录与执行器。
 *
 * 每个活动直接调用网站「批量日常」里同一套任务代码（src/utils/batch/*、DailyTaskRunner），
 * 这里只负责把浏览器页面提供给它们的依赖（账号列表、连接管理、日志等）换成服务器端实现。
 */
import { reactive, ref } from "vue";
import { defaultBlackMarketPurchaseList } from "@/utils/batch/blackMarketConfig";
import {
  calculateMonthProgress,
  createTasksApex,
  createTasksArena,
  createTasksCampChallenge,
  createTasksHangUp,
  createTasksItem,
  createTasksStore,
  createTasksXuanwuBlessing,
  getTodayStartSec,
  isTodayAvailable,
  pickArenaTargetId,
} from "@/utils/batch/index.js";
import { DailyTaskRunner } from "@/utils/dailyTaskRunner";

/**
 * 活动目录。steps 为依次调用的任务函数名（由 buildTaskSet 提供）。
 * defaultTimes 为北京时间 HH:mm。
 */
export const JOB_CATALOG = [
  {
    key: "daily",
    label: "日常任务",
    desc: "按服务器任务进度补做每日任务并领奖（签到、挂机、竞技场、招募、开箱、邮件等）",
    steps: ["startBatch"],
    defaultOn: true,
    defaultTimes: ["06:30"],
  },
  {
    key: "hangup",
    label: "领取挂机 + 加钟",
    desc: "领取挂机奖励并补满挂机时间",
    steps: ["claimHangUpRewards", "batchAddHangUpTime"],
    defaultOn: true,
    defaultTimes: ["08:00", "14:00", "20:00"],
  },
  {
    key: "arena",
    label: "竞技场战斗 3 次",
    desc: "竞技场开放时间（6:00–22:00）内打 3 场",
    steps: ["batcharenafight"],
    defaultOn: false,
    defaultTimes: ["12:00"],
  },
  {
    key: "clubSign",
    label: "俱乐部签到",
    desc: "俱乐部每日签到",
    steps: ["batchclubsign"],
    defaultOn: false,
    defaultTimes: ["06:40"],
  },
  {
    key: "collection",
    label: "珍宝阁免费领取",
    desc: "领取珍宝阁每日免费奖励",
    steps: ["collection_claimfreereward"],
    defaultOn: false,
    defaultTimes: ["06:45"],
  },
  {
    key: "genie",
    label: "灯神扫荡",
    desc: "一键扫荡灯神",
    steps: ["batchGenieSweep"],
    defaultOn: false,
    defaultTimes: ["07:00"],
  },
  {
    key: "xuanwu",
    label: "玄武赐福",
    desc: "一键玄武赐福",
    steps: ["batchXuanwuBlessing"],
    defaultOn: false,
    defaultTimes: ["07:05"],
  },
  {
    key: "camp",
    label: "营地挑战 + 领奖",
    desc: "营地挑战后领取营地任务奖励",
    steps: ["batchCampChallenge", "batchCampClaimTasks"],
    defaultOn: false,
    defaultTimes: ["07:10"],
  },
  {
    key: "blackMarket",
    label: "黑市采购",
    desc: "按默认采购清单购买黑市商品",
    steps: ["store_purchase"],
    defaultOn: false,
    defaultTimes: ["07:20"],
  },
  {
    key: "apexGuess",
    label: "逐鹿盐山竞猜",
    desc: "淘汰赛期间自动押助威最高的队伍（不在开放期会自动跳过）",
    steps: ["batchApexGuess"],
    defaultOn: false,
    defaultTimes: ["19:05", "21:35"],
  },
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * 为一次执行构建任务函数集合。
 * @param {object} ctx
 * @param {object} ctx.tokenStore 服务器端 tokenStore
 * @param {Array} ctx.accounts 本次参与的账号（含 roleToken）
 * @param {object} ctx.logger 日志
 * @param {() => boolean} ctx.isStopped 是否已请求停止
 */
export function buildTaskSet({ tokenStore, accounts, logger, isStopped }) {
  const tokens = ref(
    accounts.map((a) => ({
      id: a.id,
      name: a.name,
      token: a.roleToken,
      wsUrl: null,
    })),
  );
  tokenStore.gameTokens = tokens.value;
  const selectedTokens = ref(accounts.map((a) => a.id));
  const tokenStatus = ref({});
  const isRunning = ref(false);
  const shouldStop = ref(false);
  const currentRunningTokenId = ref(null);
  const connectionQueue = { active: 0 };
  const batchSettings = reactive({
    blackMarketPurchaseList: defaultBlackMarketPurchaseList.map((item) => ({
      ...item,
    })),
    commandDelay: 500,
    taskDelay: 500,
    actionDelay: 300,
    battleDelay: 500,
    refreshDelay: 1000,
    longDelay: 3000,
    maxActive: 2,
    connectionTimeout: 15000,
    reconnectDelay: 1500,
  });

  // 停止请求同步到任务代码读取的 shouldStop
  const stopWatch = setInterval(() => {
    if (isStopped()) shouldStop.value = true;
  }, 500);

  const addLog = (entry) =>
    logger.add(entry?.type || "info", entry?.message ?? "");
  const message = {
    success: (m) => logger.success(m),
    info: (m) => logger.info(m),
    warning: (m) => logger.warn(m),
    error: (m) => logger.error(m),
  };

  const waitForConnection = async (
    tokenId,
    timeout = batchSettings.connectionTimeout,
  ) => {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      const status = tokenStore.getWebSocketStatus(tokenId);
      if (status === "connected") return true;
      if (status === "error") return false;
      await sleep(500);
    }
    return false;
  };

  const waitForConnectionSlot = async () => {
    while (connectionQueue.active >= batchSettings.maxActive) {
      if (shouldStop.value) break;
      await sleep(1000);
    }
    if (shouldStop.value) {
      const error = new Error("已停止，取消等待连接");
      error.interrupted = true;
      throw error;
    }
    connectionQueue.active++;
  };

  const releaseConnectionSlot = () => {
    if (connectionQueue.active > 0) connectionQueue.active--;
  };

  /** 与 BatchDailyTasks.vue 的 ensureConnection 同语义（含重连、取战斗版本） */
  const ensureConnection = async (
    tokenId,
    maxRetries = 2,
    onSlotChange = null,
  ) => {
    const latest = tokens.value.find((t) => t.id === tokenId);
    if (!latest) throw new Error(`Token not found: ${tokenId}`);
    let connected = tokenStore.getWebSocketStatus(tokenId) === "connected";
    if (!connected) {
      await waitForConnectionSlot();
      onSlotChange?.(true);
      tokenStore.createWebSocketConnection(tokenId, latest.token, latest.wsUrl);
      connected = await waitForConnection(tokenId);
      for (let i = 0; !connected && i < maxRetries; i++) {
        addLog({
          type: "warning",
          message: `${latest.name}: 连接超时，重连中...`,
        });
        tokenStore.closeWebSocketConnection(tokenId);
        await sleep(batchSettings.reconnectDelay);
        tokenStore.createWebSocketConnection(
          tokenId,
          latest.token,
          latest.wsUrl,
        );
        connected = await waitForConnection(tokenId);
      }
      if (!connected) {
        try {
          tokenStore.closeWebSocketConnection(tokenId);
        } finally {
          releaseConnectionSlot();
          onSlotChange?.(false);
        }
        throw new Error("连接失败 (重试后仍超时)");
      }
    }
    try {
      await tokenStore.sendMessageWithPromise(
        tokenId,
        "role_getroleinfo",
        {},
        5000,
      );
      const res = await tokenStore.sendMessageWithPromise(
        tokenId,
        "fight_startlevel",
        {},
        5000,
      );
      if (res?.battleData?.version)
        tokenStore.setBattleVersion(res.battleData.version);
    } catch (e) {
      addLog({ type: "warning", message: `初始化数据失败: ${e.message}` });
    }
    return true;
  };

  const loadSettings = (tokenId) => {
    const defaults = {
      arenaFormation: 1,
      towerFormation: 1,
      bossFormation: 1,
      bossTimes: 2,
      claimBottle: true,
      payRecruit: true,
      openBox: true,
      arenaEnable: true,
      claimHangUp: true,
      claimEmail: true,
      blackMarketPurchase: true,
    };
    try {
      const raw = localStorage.getItem(`daily-settings:${tokenId}`);
      return raw ? { ...defaults, ...JSON.parse(raw) } : defaults;
    } catch {
      return defaults;
    }
  };

  const deps = {
    selectedTokens,
    tokens,
    tokenStatus,
    isRunning,
    shouldStop,
    ensureConnection,
    releaseConnectionSlot,
    connectionQueue,
    batchSettings,
    tokenStore,
    addLog,
    message,
    currentRunningTokenId,
    delayConfig: {
      command: batchSettings.commandDelay,
      task: batchSettings.taskDelay,
      action: batchSettings.actionDelay,
      battle: batchSettings.battleDelay,
      refresh: batchSettings.refreshDelay,
      long: batchSettings.longDelay,
    },
    logs: ref([]),
    logContainer: ref(null),
    autoScrollLog: ref(false),
    nextTick: async () => {},
    currentSettings: reactive(loadSettings("")),
    helperSettings: reactive({
      boxType: 2001,
      fishType: 1,
      count: 100,
      targetPoints: 1000,
    }),
    pickArenaTargetId,
    getTodayStartSec,
    isTodayAvailable,
    calculateMonthProgress,
    loadSettings,
  };

  /** 「日常任务」：与 BatchDailyTasks.vue 的 startBatch 相同流程 */
  const startBatch = async () => {
    isRunning.value = true;
    try {
      await Promise.all(
        selectedTokens.value.map(async (tokenId) => {
          if (shouldStop.value) return;
          const token = tokens.value.find((t) => t.id === tokenId);
          let ownsSlot = false;
          try {
            addLog({
              type: "info",
              message: `=== 开始执行日常: ${token.name} ===`,
            });
            await ensureConnection(tokenId, 2, (owned) => {
              ownsSlot = owned;
            });
            const runner = new DailyTaskRunner(tokenStore, {
              commandDelay: batchSettings.commandDelay,
              taskDelay: batchSettings.taskDelay,
            });
            const result = await runner.run(tokenId, {
              shouldStop: () => shouldStop.value,
              onLog: (log) =>
                addLog({ ...log, message: `${token.name}: ${log.message}` }),
              onProgress: (p) =>
                addLog({
                  type: "info",
                  message: `${token.name}: 每日任务完成并领奖 ${p}%`,
                }),
            });
            addLog({
              type: result.incomplete ? "warning" : "success",
              message: result.incomplete
                ? `=== ${token.name} 本轮结束，${result.incomplete} 个步骤待继续 ===`
                : `=== ${token.name} 日常执行完成 ===`,
            });
          } catch (error) {
            addLog({
              type: error.interrupted ? "warning" : "error",
              message: `${token.name}: ${error.message}`,
            });
          } finally {
            if (ownsSlot) {
              try {
                tokenStore.closeWebSocketConnection(tokenId);
              } finally {
                releaseConnectionSlot();
              }
            }
          }
        }),
      );
    } finally {
      isRunning.value = false;
    }
  };

  const tasks = {
    startBatch,
    ...createTasksHangUp(deps),
    ...createTasksArena(deps),
    ...createTasksItem(deps),
    ...createTasksStore(deps),
    ...createTasksCampChallenge(deps),
    ...createTasksXuanwuBlessing(deps),
    ...createTasksApex(deps),
  };

  const dispose = () => {
    clearInterval(stopWatch);
    tokenStore.closeAll();
  };

  return { tasks, dispose, isRunning };
}

/**
 * 执行一个活动：依次跑它的各个步骤。任务函数自身会处理连接/断开。
 * @returns {Promise<{lostTokenIds: string[]}>} 执行中意外掉线（可能被顶号）的账号
 */
export async function runJob(job, ctx) {
  const set = buildTaskSet(ctx);
  const lost = new Set();
  try {
    for (const step of job.steps) {
      if (ctx.isStopped()) break;
      const fn = set.tasks[step];
      if (typeof fn !== "function") {
        ctx.logger.error(`任务函数不存在: ${step}`);
        continue;
      }
      // 上一步若仍在运行（个别任务异步收尾），稍等
      for (let i = 0; i < 60 && set.isRunning.value; i++) await sleep(1000);
      await fn();
      for (const id of ctx.tokenStore.takeLostConnections()) lost.add(id);
    }
  } finally {
    for (const id of ctx.tokenStore.takeLostConnections()) lost.add(id);
    set.dispose();
  }
  return { lostTokenIds: [...lost] };
}
