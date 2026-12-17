/**
 * 托管服务 HTTP 接口：只监听 127.0.0.1，经 nginx 的 /api/automation/ 转发，
 * 访问密码由 nginx 校验（与账号同步目录共用）。
 */
import http from "node:http";
import { JOB_CATALOG } from "./jobs.js";
import { nowParts } from "./scheduler.js";

const PREFIX = "/api/automation";
const MAX_BODY = 256 * 1024;

const send = (res, code, data) => {
  res.writeHead(code, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(data));
};

const readBody = (req) =>
  new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error("请求体过大"), { status: 413 }));
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => {
      try {
        resolve(
          chunks.length
            ? JSON.parse(Buffer.concat(chunks).toString("utf8"))
            : {},
        );
      } catch {
        reject(Object.assign(new Error("JSON 格式错误"), { status: 400 }));
      }
    });
    req.on("error", reject);
  });

export function createApiServer({
  configStore,
  accountSource,
  scheduler,
  logger,
}) {
  const accountView = () => {
    const synced = configStore.state().settingsSyncedAt || {};
    return accountSource.list().map((a) => ({
      accountKey: a.roleId || a.id,
      roleId: a.roleId,
      name: a.name,
      enabled: configStore.isAccountEnabled(a.roleId || a.id),
      settingsSyncedAt: synced[a.roleId] || null,
    }));
  };

  const handlers = {
    "GET /state": () => ({
      serverTime: nowParts(),
      config: configStore.get(),
      catalog: JOB_CATALOG.map((job) => ({
        jobKey: job.key,
        label: job.label,
        desc: job.desc,
        defaultTimes: job.defaultTimes,
      })),
      accounts: accountView(),
      lastRuns: configStore.state().lastRuns,
      ...scheduler.status(),
    }),
    "PUT /config": async (req) => {
      const patch = await readBody(req);
      const before = configStore.get().enabled;
      const cfg = configStore.update(patch);
      if ("enabled" in patch && before !== cfg.enabled) {
        logger.info(cfg.enabled ? "✅ 自动托管已开启" : "⏸ 自动托管已关闭");
      }
      return { config: cfg };
    },
    "POST /run": async (req) => {
      const { job } = await readBody(req);
      if (!JOB_CATALOG.some((item) => item.key === job)) {
        throw Object.assign(new Error("未知活动"), { status: 400 });
      }
      return { queued: scheduler.runNow(job) };
    },
    "POST /run-all": () => scheduler.runAll(),
    "POST /stop": () => ({ stopping: scheduler.requestStop() }),
    "GET /logs": (req, url) => ({
      logs: logger.since(Number(url.searchParams.get("after")) || 0, 800),
    }),
    // 网页把本浏览器里各账号的「每日任务设置」按 roleId 同步过来
    "PUT /daily-settings": async (req) => {
      const body = (await readBody(req)) || {};
      const byRole = new Map(accountSource.list().map((a) => [a.roleId, a]));
      const synced = [];
      const syncedRoles = [];
      for (const [roleId, settings] of Object.entries(body)) {
        const acc = byRole.get(String(roleId));
        if (!acc || !settings || typeof settings !== "object") continue;
        localStorage.setItem(
          `daily-settings:${acc.id}`,
          JSON.stringify(settings),
        );
        synced.push(acc.name);
        syncedRoles.push(String(roleId));
      }
      configStore.saveState((s) => {
        s.settingsSyncedAt = s.settingsSyncedAt || {};
        for (const roleId of syncedRoles) {
          s.settingsSyncedAt[roleId] = new Date().toISOString();
        }
      });
      if (synced.length)
        logger.info(`已同步每日任务设置：${synced.join("、")}`);
      return { synced };
    },
  };

  return http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    if (!url.pathname.startsWith(PREFIX))
      return send(res, 404, { error: "not found" });
    const route = `${req.method} ${url.pathname.slice(PREFIX.length) || "/"}`;
    const handler = handlers[route];
    if (!handler) return send(res, 404, { error: "not found" });
    try {
      send(res, 200, await handler(req, url));
    } catch (error) {
      send(res, error.status || 500, { error: error.message });
    }
  });
}
