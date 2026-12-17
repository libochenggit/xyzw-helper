/**
 * 游戏服务器访问入口（统一走同源转发）
 *
 * 部分网络环境下浏览器无法直连 *.hortorgames.com（TLS 握手被重置），
 * 因此所有游戏 HTTP / WebSocket / 资源请求都改为请求本站的 /api/xyzw-* 路径，
 * 由反向代理转发到官方服务器：
 *   - 生产：nginx（见 deploy/nginx-xyzw.conf 同名 location）
 *   - 开发：vite.config.js 中的 server.proxy
 *
 *   /api/xyzw-game    -> https://xxz-xyzw.hortorgames.com      （login/authuser、login/serverlist）
 *   /api/xyzw-ws      -> wss://xxz-xyzw.hortorgames.com        （/agent 游戏长连接）
 *   /api/xyzw-new-ws  -> wss://xxz-xyzw-new.hortorgames.com    （/agent 军团战长连接）
 *   /api/xyzw-res     -> https://xxz-xyzw-res.hortorgames.com  （任务配置、图标等静态资源）
 */

// 非浏览器环境（服务器端自动托管、node 测试）没有同源转发，直连官方地址
const IN_BROWSER = typeof location !== "undefined" && Boolean(location.host);

export const XYZW_GAME_HTTP_BASE = IN_BROWSER
  ? "/api/xyzw-game"
  : "https://xxz-xyzw.hortorgames.com";
export const XYZW_RES_BASE = IN_BROWSER
  ? "/api/xyzw-res"
  : "https://xxz-xyzw-res.hortorgames.com";

function sameOriginWsBase() {
  if (typeof location === "undefined" || !location.host) {
    // 非浏览器环境（node 测试等）没有同源可用，退回官方地址
    return null;
  }
  const protocol = location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${location.host}`;
}

/** 主游戏 WebSocket agent 地址（不含查询参数） */
export function getXyzwWsAgentUrl() {
  const base = sameOriginWsBase();
  return base
    ? `${base}/api/xyzw-ws/agent`
    : "wss://xxz-xyzw.hortorgames.com/agent";
}

/** 军团战 WebSocket agent 地址（不含查询参数） */
export function getXyzwNewWsAgentUrl() {
  const base = sameOriginWsBase();
  return base
    ? `${base}/api/xyzw-new-ws/agent`
    : "wss://xxz-xyzw-new.hortorgames.com/agent";
}
