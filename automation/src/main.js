/**
 * XYZW 自动托管服务入口。
 * 环境变量：
 *   XYZW_AUTOMATION_DATA  数据目录（配置、运行记录、日志、localStorage），默认 ./data
 *   XYZW_BIN_DIR          BIN 目录，默认 /var/www/xyzw-bins
 *   XYZW_AUTOMATION_PORT  监听端口（仅 127.0.0.1），默认 3101
 */
import "./shims.js";
import path from "node:path";
import { createAccountSource } from "./accounts.js";
import { createApiServer } from "./api.js";
import { createConfigStore } from "./config.js";
import { JOB_CATALOG } from "./jobs.js";
import { createLogger } from "./logger.js";
import { createScheduler } from "./scheduler.js";

// 复用的前端模块会打印大量调试日志，服务里只保留告警以上（进 journal）
for (const level of ["log", "debug", "info"]) console[level] = () => {};

const dataDir = path.resolve(process.env.XYZW_AUTOMATION_DATA || "data");
const binDir = process.env.XYZW_BIN_DIR || "/var/www/xyzw-bins";
const port = Number(process.env.XYZW_AUTOMATION_PORT) || 3101;

const logger = createLogger(dataDir);
const configStore = createConfigStore(dataDir, JOB_CATALOG);
const accountSource = createAccountSource(binDir, logger);
const scheduler = createScheduler({ configStore, accountSource, logger });
const server = createApiServer({
  configStore,
  accountSource,
  scheduler,
  logger,
});

process.on("unhandledRejection", (e) =>
  logger.error(`未处理的异常: ${e?.message || e}`),
);

server.listen(port, "127.0.0.1", () => {
  logger.info(
    `托管服务已启动（${configStore.get().enabled ? "托管中" : "托管已关闭"}），账号 ${accountSource.list().length} 个`,
  );
  scheduler.start();
  setInterval(() => logger.prune(), 86400_000);
});

const shutdown = () => {
  scheduler.stopTimer();
  server.close();
  setTimeout(() => process.exit(0), 300);
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
