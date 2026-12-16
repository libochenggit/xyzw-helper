/**
 * 从自建服务器同步 BIN 账号。
 *
 * 服务器上 `/private-bins/` 由 nginx Basic Auth 保护（见 deploy/nginx-xyzw.conf），
 * 目录下的 index.json 列出 BIN 文件名，例如：
 *   { "files": ["bin-123服-0-404615140-大秦·武.bin"] }
 * 第一次请求时浏览器会弹出用户名/密码框，之后本次会话内自动携带。
 * 未部署该目录时 index.json 返回 404，同步静默跳过。
 */
import { getTokenId, transformToken } from "@/utils/token";

const SYNC_BASE = `${import.meta.env.BASE_URL}private-bins/`;
const AUTO_SYNC_FLAG = "xyzw:server-bins-auto-synced";

const BIN_NAME_RE = /^bin-(.*?)服-([0-2])-\d{6,12}-(.*)\.bin$/;

const parseBinFileName = (fileName) => {
  const match = String(fileName || "").match(BIN_NAME_RE);
  if (!match) {
    return { name: String(fileName || "").replace(/\.bin$/i, ""), server: "" };
  }
  const [, server, roleIndex, roleName] = match;
  return {
    name: `${server}_${roleIndex}_${roleName}`,
    server: `${server}${roleIndex}`,
  };
};

const fetchOk = async (url, as) => {
  const response = await fetch(url, {
    cache: "no-store",
    credentials: "same-origin",
  });
  if (response.status === 404) return { status: 404 };
  if (response.status === 401) {
    throw Object.assign(new Error("服务器账号同步需要访问密码，未通过验证"), {
      unauthorized: true,
    });
  }
  if (!response.ok)
    throw new Error(`请求 ${url} 失败: HTTP ${response.status}`);
  // 未配置 /private-bins/ 时，SPA 回退会返回 index.html，视为不可用
  if (/text\/html/i.test(response.headers.get("content-type") || "")) {
    return { status: 404 };
  }
  return { status: response.status, data: await response[as]() };
};

/**
 * @param {object} deps
 * @param {ReturnType<import("@/stores/tokenStore").useTokenStore>} deps.tokenStore
 * @param {(key: string, buf: ArrayBuffer) => Promise<boolean>} deps.storeArrayBuffer
 * @returns {Promise<{available: boolean, added: string[], updated: string[], failed: {file: string, error: string}[]}>} 同步结果
 */
export async function syncServerBins({ tokenStore, storeArrayBuffer }) {
  const result = { available: false, added: [], updated: [], failed: [] };

  const manifest = await fetchOk(`${SYNC_BASE}index.json`, "json");
  if (manifest.status === 404) return result;
  result.available = true;

  const files = Array.isArray(manifest.data?.files) ? manifest.data.files : [];
  for (const file of files) {
    if (typeof file !== "string" || !/\.bin$/i.test(file) || file.includes("/"))
      continue;
    try {
      const { data: buffer } = await fetchOk(
        `${SYNC_BASE}${encodeURIComponent(file)}`,
        "arrayBuffer",
      );
      if (!buffer) throw new Error("文件不存在");
      const tokenId = getTokenId(buffer);
      const roleToken = await transformToken(buffer);
      const saved = await storeArrayBuffer(tokenId, buffer);
      if (!saved) throw new Error("保存 BIN 到浏览器失败");

      const meta = parseBinFileName(file);
      const existing = tokenStore.gameTokens.find((t) => t.id === tokenId);
      if (existing) {
        tokenStore.updateToken(tokenId, {
          token: roleToken,
          importMethod: "bin",
          lastRefreshed: Date.now(),
        });
        result.updated.push(existing.name || meta.name);
      } else {
        tokenStore.addToken({
          id: tokenId,
          token: roleToken,
          name: meta.name,
          server: meta.server,
          wsUrl: "",
          importMethod: "bin",
        });
        result.added.push(meta.name);
      }
    } catch (error) {
      if (error?.unauthorized) throw error;
      result.failed.push({ file, error: error?.message || String(error) });
    }
  }
  return result;
}

let autoSyncPromise = null;

/**
 * 应用启动时调用：新浏览器（没有账号、也没自动同步过）自动同步一次，多处调用只执行一次。
 * @param {object} deps 同 syncServerBins
 * @returns {Promise<object|null>} 同步结果；未触发或失败时为 null
 */
export function autoSyncServerBinsOnce(deps) {
  if (autoSyncPromise) return autoSyncPromise;
  if (!shouldAutoSyncServerBins(deps.tokenStore)) return Promise.resolve(null);
  autoSyncPromise = syncServerBins(deps)
    .catch((error) => {
      console.warn("服务器账号自动同步失败:", error?.message || error);
      return null;
    })
    .finally(markAutoSyncedServerBins);
  return autoSyncPromise;
}

/** 新浏览器（还没有任何账号、也没自动同步过）才自动同步一次。 */
export function shouldAutoSyncServerBins(tokenStore) {
  try {
    if (localStorage.getItem(AUTO_SYNC_FLAG)) return false;
  } catch {
    return false;
  }
  return tokenStore.gameTokens.length === 0;
}

export function markAutoSyncedServerBins() {
  try {
    localStorage.setItem(AUTO_SYNC_FLAG, new Date().toISOString());
  } catch {
    /* ignore */
  }
}
