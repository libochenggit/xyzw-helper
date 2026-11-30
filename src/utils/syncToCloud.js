// ============ 云端同步工具 ============
// 把前端 IndexedDB 里的 token 同步到 Railway 后端 Supabase
// 独立模块，不碰原有 tokenStore 核心逻辑

export const RAILWAY_API_BASE =
  (import.meta.env.VITE_RAILWAY_API_BASE ||
    "https://positive-communication-production-2573197c.up.railway.app") +
  "/api";

export const API_KEY = import.meta.env.VITE_API_KEY || "lbcabc123xyz789";

/**
 * 把前端 IndexedDB gameTokens 转换为后端 Supabase tokens 表格式
 * @param {Object} gameTokens - localTokenStore.gameTokens (key=roleId)
 * @returns {Array} Supabase tokens 表的行数组
 */
export function convertToSupabaseTokens(gameTokens) {
  if (!gameTokens || typeof gameTokens !== "object") return [];

  return Object.values(gameTokens).map((t) => ({
    roleid: String(t.roleId ?? t.roleid ?? ""),
    name: t.roleName || t.name || String(t.roleId ?? ""),
    token: t.token || t.roleToken || "",
    server: t.server || "",
    ws_url: t.wsUrl || null,
    enabled: true,
    remark: t.remark || "",
  }));
}

/**
 * 同步所有本地 token 到云端（覆盖式 upsert）
 * @param {Object} gameTokens - localTokenStore.gameTokens
 * @returns {Promise<{synced: number}>}
 */
export async function syncTokensToCloud(gameTokens) {
  const tokens = convertToSupabaseTokens(gameTokens);
  if (tokens.length === 0) {
    return { synced: 0, message: "没有 token 需要同步" };
  }

  const res = await fetch(`${RAILWAY_API_BASE}/tokens/sync`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": API_KEY,
    },
    body: JSON.stringify(tokens),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || `同步失败: ${res.status}`);
  }

  const data = await res.json();
  return { synced: data.synced || tokens.length };
}

/**
 * 从云端拉取所有 token
 * @returns {Promise<Array>} Supabase tokens 表的行数组
 */
export async function fetchTokensFromCloud() {
  const res = await fetch(`${RAILWAY_API_BASE}/tokens`, {
    headers: {
      "x-api-key": API_KEY,
    },
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || `拉取失败: ${res.status}`);
  }

  return res.json();
}

/**
 * 拉取云端 cron 任务列表
 */
export async function fetchCloudTasks() {
  const res = await fetch(`${RAILWAY_API_BASE}/tasks`, {
    headers: { "x-api-key": API_KEY },
  });
  if (!res.ok) throw new Error(`拉取任务失败: ${res.status}`);
  return res.json();
}

/**
 * 手动触发一次云端任务
 */
export async function runCloudTask(taskId) {
  const res = await fetch(`${RAILWAY_API_BASE}/tasks/${taskId}/run`, {
    method: "POST",
    headers: { "x-api-key": API_KEY },
  });
  if (!res.ok) throw new Error(`触发任务失败: ${res.status}`);
  return res.json();
}

/**
 * 拉取云端执行日志
 */
export async function fetchCloudLogs(limit = 50) {
  const res = await fetch(`${RAILWAY_API_BASE}/logs/db?limit=${limit}`, {
    headers: { "x-api-key": API_KEY },
  });
  if (!res.ok) throw new Error(`拉取日志失败: ${res.status}`);
  return res.json();
}
