/**
 * 调度器：每 30 秒检查一次（北京时间），到点的活动放入队列，依次执行。
 * - 同一活动的同一时间点每天只执行一次（记录在 state.json）；
 *   服务重启或繁忙错过时间点时，10 分钟内仍会补执行。
 * - 执行中账号意外掉线（被顶号 / 断网）：活动结束后 5 分钟，只给掉线的账号重新上号再执行一次，
 *   最多重试 3 次（任务本身会先读服务器进度，只补没完成的部分）。
 * - 「立即上号」：把所有已开启、且本时段还没完成的活动依次执行。
 */
import { JOB_CATALOG, runJob } from "./jobs.js";
import { createNodeTokenStore } from "./nodeTokenStore.js";

const CATCH_UP_MIN = 10;
const KEEP_DONE_DAYS = 3;
const RETRY_DELAY_MS = 5 * 60 * 1000;
const MAX_RETRIES = 3;
const TZ = "Asia/Shanghai";

export const nowParts = (d = new Date()) => {
  const date = d.toLocaleDateString("sv-SE", { timeZone: TZ });
  const hm = d.toLocaleTimeString("en-GB", {
    timeZone: TZ,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const [h, m] = hm.split(":").map(Number);
  return { date, hm, minutes: h * 60 + m };
};

const toMinutes = (t) => {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
};

/** 北京时间某天某分钟对应的时间戳 */
const beijingTime = (date, minutes) => {
  const hh = String(Math.floor(minutes / 60)).padStart(2, "0");
  const mm = String(minutes % 60).padStart(2, "0");
  return Date.parse(`${date}T${hh}:${mm}:00+08:00`);
};

export function createScheduler({ configStore, accountSource, logger }) {
  const queue = [];
  let running = null; // { jobKey, label, startedAt, trigger, attempt }
  let stopRequested = false;
  const retryTimers = new Map(); // jobKey -> { timer, at, accountIds, attempt }

  const findJob = (jobKey) => JOB_CATALOG.find((job) => job.key === jobKey);
  const accountKey = (a) => a.roleId || a.id;

  /**
   * @param {string} jobKey 活动
   * @param {string} trigger schedule | manual | runAll | retry
   * @param {object} [opts]
   * @param {string[]} [opts.accountKeys] 只执行这些账号（重试时用）
   * @param {number} [opts.attempt] 第几次重试
   */
  const enqueue = (jobKey, trigger, opts = {}) => {
    if (!findJob(jobKey)) return false;
    const full = !opts.accountKeys;
    if (
      full &&
      (running?.jobKey === jobKey ||
        queue.some((q) => q.jobKey === jobKey && !q.accountKeys))
    ) {
      return false;
    }
    // 完整执行会覆盖同活动的待重试
    if (full) cancelRetry(jobKey);
    queue.push({ jobKey, trigger, ...opts });
    setImmediate(drain);
    return true;
  };

  const cancelRetry = (jobKey) => {
    const pending = retryTimers.get(jobKey);
    if (pending) {
      clearTimeout(pending.timer);
      retryTimers.delete(jobKey);
    }
  };

  const scheduleRetry = (job, accounts, attempt) => {
    cancelRetry(job.key);
    const names = accounts.map((a) => a.name).join("、");
    if (attempt > MAX_RETRIES) {
      logger.error(
        `「${job.label}」${names} 已重试 ${MAX_RETRIES} 次仍掉线，本次放弃，等下一个执行时间`,
      );
      return false;
    }
    const at = Date.now() + RETRY_DELAY_MS;
    const timer = setTimeout(() => {
      retryTimers.delete(job.key);
      enqueue(job.key, "retry", {
        accountKeys: accounts.map(accountKey),
        attempt,
      });
    }, RETRY_DELAY_MS);
    retryTimers.set(job.key, {
      timer,
      at,
      accountKeys: accounts.map(accountKey),
      attempt,
    });
    logger.warn(
      `「${job.label}」执行中 ${names} 掉线（可能被顶号），5 分钟后重新上号继续（第 ${attempt}/${MAX_RETRIES} 次）`,
    );
    return true;
  };

  const prepareAccounts = async (onlyKeys) => {
    const all = accountSource
      .list()
      .filter((a) => configStore.isAccountEnabled(accountKey(a)))
      .filter((a) => !onlyKeys || onlyKeys.includes(accountKey(a)));
    const ready = [];
    for (const a of all) {
      try {
        // 重试时强制换新 Token：被顶号后旧 Token 可能已失效
        ready.push({
          ...a,
          roleToken: await accountSource.getRoleToken(a, Boolean(onlyKeys)),
        });
      } catch (error) {
        logger.error(
          `${a.name}: 用 BIN 换取 Token 失败（${error.message}），本次跳过。BIN 可能已失效，需要重新导出`,
        );
      }
    }
    return ready;
  };

  const triggerText = {
    schedule: "定时",
    manual: "手动",
    runAll: "立即上号",
    retry: "掉线重试",
  };

  const drain = async () => {
    if (running || queue.length === 0) return;
    const item = queue.shift();
    const { jobKey, trigger, accountKeys } = item;
    const attempt = item.attempt || 0;
    const job = findJob(jobKey);
    stopRequested = false;
    running = {
      jobKey,
      label: job.label,
      startedAt: new Date().toISOString(),
      trigger,
      attempt,
    };
    const started = Date.now();
    let ok = true;
    let pendingRetry = false;
    logger.info(
      `▶ 开始执行「${job.label}」（${triggerText[trigger] || trigger}${attempt ? ` 第 ${attempt} 次` : ""}）`,
    );
    try {
      const accounts = await prepareAccounts(accountKeys);
      if (accounts.length === 0) {
        logger.warn(`「${job.label}」没有可用账号，跳过`);
      } else {
        const tokenStore = createNodeTokenStore({
          log: (lvl, m) => logger.add(lvl, m),
        });
        const { lostTokenIds } = await runJob(job, {
          tokenStore,
          accounts,
          logger,
          isStopped: () => stopRequested,
        });
        const lost = accounts.filter((a) => lostTokenIds.includes(a.id));
        if (lost.length && !stopRequested) {
          pendingRetry = scheduleRetry(job, lost, attempt + 1);
          if (!pendingRetry) ok = false;
        }
      }
    } catch (error) {
      ok = false;
      logger.error(`「${job.label}」执行出错: ${error.message}`);
    } finally {
      const durationMs = Date.now() - started;
      const stopped = stopRequested;
      configStore.saveState((s) => {
        s.lastRuns[jobKey] = {
          at: new Date().toISOString(),
          ok: ok && !stopped,
          durationMs,
          stopped,
          pendingRetry,
          partial: Boolean(accountKeys),
        };
      });
      logger.add(
        ok && !stopped ? "success" : "warning",
        `■ 「${job.label}」${stopped ? "已停止" : pendingRetry ? "结束（有账号待重试）" : "结束"}，用时 ${Math.round(durationMs / 1000)} 秒`,
      );
      running = null;
      setImmediate(drain);
    }
  };

  const markDone = (mark, today) => {
    configStore.saveState((s) => {
      s.done[mark] = true;
      for (const k of Object.keys(s.done)) {
        const age =
          (Date.parse(today) - Date.parse(k.slice(0, 10))) / 86400_000;
        if (!(age <= KEEP_DONE_DAYS)) delete s.done[k];
      }
    });
  };

  const tick = () => {
    const cfg = configStore.get();
    if (!cfg.enabled) return;
    const { date, minutes } = nowParts();
    for (const job of JOB_CATALOG) {
      const jobCfg = cfg.jobs[job.key];
      if (!jobCfg?.enabled) continue;
      for (const t of jobCfg.times) {
        const due = toMinutes(t);
        if (minutes < due || minutes - due > CATCH_UP_MIN) continue;
        const mark = `${date}|${job.key}|${t}`;
        if (configStore.state().done[mark]) continue;
        markDone(mark, date);
        enqueue(job.key, "schedule");
      }
    }
  };

  /**
   * 本时段是否已完成：在「今天最近一个已到的执行时间」之后（还没到任何执行时间则为今天 0 点之后）
   * 有一次成功、且没有待重试账号的执行。
   */
  const isDoneThisPeriod = (jobKey) => {
    const last = configStore.state().lastRuns?.[jobKey];
    if (!last?.ok || last.pendingRetry || last.stopped) return false;
    const { date, minutes } = nowParts();
    const times = configStore.get().jobs[jobKey]?.times || [];
    const passed = times.map(toMinutes).filter((m) => m <= minutes);
    const periodStart = beijingTime(
      date,
      passed.length ? Math.max(...passed) : 0,
    );
    return Date.parse(last.at) >= periodStart;
  };

  /** 「立即上号」：依次执行所有已开启、且本时段还没完成的活动 */
  const runAll = () => {
    const cfg = configStore.get();
    const queued = [];
    const skipped = [];
    for (const job of JOB_CATALOG) {
      if (!cfg.jobs[job.key]?.enabled) continue;
      if (isDoneThisPeriod(job.key)) {
        skipped.push(job.label);
        continue;
      }
      if (enqueue(job.key, "runAll")) queued.push(job.label);
      else skipped.push(job.label);
    }
    logger.info(
      `「立即上号」：执行 ${queued.length} 项${queued.length ? `（${queued.join("、")}）` : ""}${skipped.length ? `，跳过已完成 ${skipped.length} 项` : ""}`,
    );
    return { queued, skipped };
  };

  /** 每个启用活动的下一次执行时间 */
  const nextRuns = () => {
    const cfg = configStore.get();
    const { minutes } = nowParts();
    const out = {};
    for (const job of JOB_CATALOG) {
      const jobCfg = cfg.jobs[job.key];
      if (!cfg.enabled || !jobCfg?.enabled || jobCfg.times.length === 0)
        continue;
      const today = jobCfg.times.find((t) => toMinutes(t) > minutes);
      out[job.key] = today ? `今天 ${today}` : `明天 ${jobCfg.times[0]}`;
    }
    return out;
  };

  let timer = null;
  return {
    start() {
      tick();
      timer = setInterval(tick, 30_000);
    },
    stopTimer: () => clearInterval(timer),
    runNow: (jobKey) => enqueue(jobKey, "manual"),
    runAll,
    requestStop() {
      queue.length = 0;
      for (const key of [...retryTimers.keys()]) cancelRetry(key);
      if (running) stopRequested = true;
      return Boolean(running);
    },
    status: () => ({
      running,
      queue: queue.map((q) => q.jobKey),
      nextRuns: nextRuns(),
      retries: Object.fromEntries(
        [...retryTimers.entries()].map(([k, v]) => [
          k,
          { at: new Date(v.at).toISOString(), attempt: v.attempt },
        ]),
      ),
      doneThisPeriod: Object.fromEntries(
        JOB_CATALOG.map((job) => [job.key, isDoneThisPeriod(job.key)]),
      ),
    }),
  };
}
