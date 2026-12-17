/**
 * 托管服务日志：内存环形缓冲（供网页轮询）+ 按天追加到文件。
 */
import fs from "node:fs";
import path from "node:path";

const MAX_MEMORY = 3000;

export function createLogger(dataDir) {
  const logDir = path.join(dataDir, "logs");
  fs.mkdirSync(logDir, { recursive: true });
  const entries = [];
  let seq = 0;

  const fileFor = (d = new Date()) =>
    path.join(
      logDir,
      `${d.toLocaleDateString("sv-SE", { timeZone: "Asia/Shanghai" })}.log`,
    );

  const add = (type, message, extra = {}) => {
    const now = new Date();
    const entry = {
      seq: ++seq,
      ts: now.toISOString(),
      time: now.toLocaleTimeString("zh-CN", {
        hour12: false,
        timeZone: "Asia/Shanghai",
      }),
      type: ["info", "success", "warning", "error"].includes(type)
        ? type
        : "info",
      message: String(message),
      ...extra,
    };
    entries.push(entry);
    if (entries.length > MAX_MEMORY)
      entries.splice(0, entries.length - MAX_MEMORY);
    fs.appendFile(
      fileFor(now),
      `${entry.ts} [${entry.type}] ${entry.message}\n`,
      () => {},
    );
    if (process.env.XYZW_AUTOMATION_STDOUT)
      console.log(`[${entry.type}] ${entry.message}`);
    return entry;
  };

  /** 清理 30 天前的日志文件 */
  const prune = () => {
    const cutoff = Date.now() - 30 * 86400_000;
    for (const f of fs.readdirSync(logDir)) {
      const full = path.join(logDir, f);
      try {
        if (fs.statSync(full).mtimeMs < cutoff) fs.unlinkSync(full);
      } catch {
        /* ignore */
      }
    }
  };

  return {
    add,
    info: (m) => add("info", m),
    success: (m) => add("success", m),
    warn: (m) => add("warning", m),
    error: (m) => add("error", m),
    since: (after = 0, limit = 500) =>
      entries.filter((e) => e.seq > after).slice(-limit),
    prune,
  };
}
