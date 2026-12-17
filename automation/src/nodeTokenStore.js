/**
 * 服务器端（Node）精简版 tokenStore。
 *
 * 只实现批量任务（src/utils/batch/*、DailyTaskRunner、connectionManager）实际用到的接口，
 * 底层复用浏览器同一套 XyzwWebSocketClient + BON 协议，行为与 src/stores/tokenStore.ts 保持一致：
 *   - 连上后发送 role_getroleinfo，收到角色信息时同步 randomSeed（system_custom）
 *   - 战斗类命令自动注入 battleVersion
 */
import { g_utils } from "@/utils/bonProtocol";
import { getXyzwWsAgentUrl } from "@/utils/gameEndpoints";
import { generateRandomSeed } from "@/utils/randomSeed";
import { XyzwWebSocketClient } from "@/utils/xyzwWebSocket";

const BATTLE_COMMANDS = new Set([
  "fight_startareaarena",
  "fight_startpvp",
  "fight_starttower",
  "fight_startboss",
  "fight_startlegionboss",
  "fight_startdungeon",
  "fight_level",
]);

/** 照搬 tokenStore.readStatisticsValue：statistics 可能是 Map 也可能是普通对象 */
function readStatisticsValue(stats, key) {
  if (!stats) return undefined;
  try {
    if (typeof stats.get === "function") return stats.get(key);
    if (Object.prototype.hasOwnProperty.call(stats, key)) return stats[key];
  } catch {
    /* ignore */
  }
  return undefined;
}

/** 照搬 tokenStore.extractLastLoginTimestamp：从角色信息里取最近登录时间 */
function extractLastLoginTimestamp(payload) {
  if (!payload) return null;
  const sources = [
    payload?.role?.statistics,
    payload?.statistics,
    payload?.role?.statisticsTime,
    payload?.statisticsTime,
  ];
  const keys = ["last:login:time", "lastLoginTime", "last_login_time"];
  for (const stats of sources) {
    if (!stats) continue;
    for (const key of keys) {
      const value = readStatisticsValue(stats, key);
      if (value !== undefined && value !== null) {
        const numeric = Number(value);
        if (!Number.isNaN(numeric) && numeric > 0) return numeric;
      }
    }
  }
  return null;
}

/**
 * @param {object} [options]
 * @param {(level: string, msg: string) => void} [options.log] 日志输出
 */
export function createNodeTokenStore({ log = () => {} } = {}) {
  const wsConnections = { value: {} };
  const gameTokens = { value: [] };
  const gameData = {
    value: { roleInfo: null, battleVersion: null, lastUpdated: null },
  };
  // 登录成功后、非本端主动关闭的断线（被顶号 / 网络断开）
  const lostConnections = [];

  const syncRandomSeed = (tokenId, payload, client) => {
    const conn = wsConnections.value[tokenId];
    if (!conn || conn.status !== "connected") return;
    const lastLogin = extractLastLoginTimestamp(payload);
    if (!lastLogin) return;
    if (conn.randomSeedSynced && conn.lastRandomSeedSource === lastLogin)
      return;
    try {
      client.send("system_custom", {
        key: "randomSeed",
        value: generateRandomSeed(lastLogin),
      });
      conn.randomSeedSynced = true;
      conn.lastRandomSeedSource = lastLogin;
    } catch (error) {
      log("warn", `同步 randomSeed 失败: ${error.message}`);
    }
  };

  const createWebSocketConnection = (
    tokenId,
    roleToken,
    customWsUrl = null,
  ) => {
    const existing = wsConnections.value[tokenId];
    if (existing?.client) {
      try {
        existing.client.disconnect();
      } catch {
        /* ignore */
      }
    }
    const url =
      customWsUrl ||
      `${getXyzwWsAgentUrl()}?p=${encodeURIComponent(roleToken)}&e=x&lang=chinese`;
    const client = new XyzwWebSocketClient({
      url,
      utils: g_utils,
      heartbeatMs: 5000,
    });
    const conn = {
      client,
      status: "connecting",
      tokenId,
      connectedAt: null,
      lastError: null,
      randomSeedSynced: false,
      lastRandomSeedSource: null,
    };
    wsConnections.value[tokenId] = conn;
    const isCurrent = () => wsConnections.value[tokenId] === conn;

    client.onConnect = () => {
      if (!isCurrent()) return;
      conn.status = "connected";
      conn.connectedAt = new Date().toISOString();
      conn.randomSeedSynced = false;
      try {
        client.send("role_getroleinfo");
      } catch {
        /* ignore */
      }
    };
    client.onDisconnect = (event) => {
      if (!isCurrent()) return;
      if (conn.status === "disconnecting") return;
      const wasOnline = conn.status === "connected" && conn.connectedAt;
      conn.status = "disconnected";
      if (wasOnline) {
        const reason = event?.reason ? ` ${event.reason}` : "";
        lostConnections.push({
          tokenId,
          at: new Date().toISOString(),
          code: event?.code,
        });
        log(
          "warning",
          `连接意外断开（code ${event?.code ?? "-"}${reason}），可能被顶号`,
        );
      }
    };
    client.onError = (error) => {
      if (!isCurrent()) return;
      conn.status = "error";
      conn.lastError = {
        timestamp: new Date().toISOString(),
        error: String(error),
      };
    };
    client.setMessageListener((message) => {
      if (!isCurrent() || !message) return;
      if (message.error) {
        const errText = String(message.error).toLowerCase();
        if (errText.includes("token") && errText.includes("expired")) {
          conn.status = "error";
          conn.lastError = {
            timestamp: new Date().toISOString(),
            error: "token expired",
          };
        }
        return;
      }
      const cmd = String(message?.cmd || "").toLowerCase();
      if (cmd === "role_getroleinforesp") {
        const body = message?.getData ? message.getData() : message?.body;
        if (body) {
          gameData.value.roleInfo = body;
          gameData.value.lastUpdated = new Date().toISOString();
        }
        syncRandomSeed(tokenId, body, client);
      }
    });
    client.init();
    return client;
  };

  const closeWebSocketConnection = (tokenId) => {
    const conn = wsConnections.value[tokenId];
    if (!conn) return;
    conn.status = "disconnecting";
    try {
      conn.client?.disconnect();
    } catch {
      /* ignore */
    }
    delete wsConnections.value[tokenId];
  };

  const getWebSocketStatus = (tokenId) =>
    wsConnections.value[tokenId]?.status || "disconnected";

  const getWebSocketClient = (tokenId) =>
    wsConnections.value[tokenId]?.client || null;

  const sendMessage = (tokenId, cmd, params = {}, options = {}) => {
    const conn = wsConnections.value[tokenId];
    if (!conn || conn.status !== "connected" || !conn.client) return false;
    try {
      conn.client.send(cmd, params, options);
      return true;
    } catch {
      return false;
    }
  };

  const sendMessageWithPromise = async (
    tokenId,
    cmd,
    params = {},
    timeout = 5000,
  ) => {
    const conn = wsConnections.value[tokenId];
    if (!conn || conn.status !== "connected" || !conn.client) {
      throw new Error(`WebSocket未连接 [${tokenId}]`);
    }
    if (BATTLE_COMMANDS.has(cmd)) {
      params = { battleVersion: gameData.value.battleVersion, ...params };
    }
    try {
      return await conn.client.sendWithPromise(cmd, params, timeout);
    } catch (error) {
      // 与浏览器端一致：「200400 操作太快」稍等重试一次
      if (String(error?.message || error).includes("200400")) {
        await new Promise((r) => setTimeout(r, 700));
        return conn.client.sendWithPromise(cmd, params, timeout);
      }
      throw error;
    }
  };

  const sendGetRoleInfo = async (tokenId, params = {}, retry = 0) => {
    try {
      const roleInfo = await sendMessageWithPromise(
        tokenId,
        "role_getroleinfo",
        params,
        15000,
      );
      if (roleInfo) {
        gameData.value.roleInfo = roleInfo;
        gameData.value.lastUpdated = new Date().toISOString();
      }
      return roleInfo;
    } catch (error) {
      if (retry < 2) {
        await new Promise((r) => setTimeout(r, 1000));
        return sendGetRoleInfo(tokenId, params, retry + 1);
      }
      throw error;
    }
  };

  const setBattleVersion = (version) => {
    gameData.value.battleVersion = version ?? null;
  };

  /** 取出并清空本次记录到的意外断线账号 ID */
  const takeLostConnections = () => {
    const ids = [...new Set(lostConnections.map((c) => c.tokenId))];
    lostConnections.length = 0;
    return ids;
  };

  const closeAll = () => {
    for (const id of Object.keys(wsConnections.value))
      closeWebSocketConnection(id);
  };

  // 与 Pinia store 一样，gameTokens / wsConnections / gameData 以 .value 读写
  return {
    get gameTokens() {
      return gameTokens.value;
    },
    set gameTokens(list) {
      gameTokens.value = list;
    },
    get wsConnections() {
      return wsConnections.value;
    },
    get gameData() {
      return gameData.value;
    },
    get selectedToken() {
      return null;
    },
    createWebSocketConnection,
    closeWebSocketConnection,
    getWebSocketStatus,
    getWebSocketClient,
    sendMessage,
    sendMessageWithPromise,
    sendGetRoleInfo,
    setBattleVersion,
    closeAll,
    takeLostConnections,
  };
}
