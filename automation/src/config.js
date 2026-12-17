/**
 * 托管配置：总开关、账号开关、各活动开关与执行时间、每账号日常设置。
 * 保存在 <数据目录>/config.json；运行记录（防重复执行）保存在 state.json。
 */
import fs from "node:fs";
import path from "node:path";

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

const readJson = (file, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
};

const writeJson = (file, data) => {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
};

export function createConfigStore(dataDir, jobCatalog) {
  const configFile = path.join(dataDir, "config.json");
  const stateFile = path.join(dataDir, "state.json");

  const defaults = () => ({
    enabled: false,
    accounts: {},
    jobs: Object.fromEntries(
      jobCatalog.map((j) => [
        j.key,
        { enabled: j.defaultOn, times: [...j.defaultTimes] },
      ]),
    ),
  });

  const normalize = (raw) => {
    const base = defaults();
    const cfg = { ...base, ...(raw || {}) };
    cfg.enabled = Boolean(cfg.enabled);
    cfg.accounts =
      typeof cfg.accounts === "object" && cfg.accounts ? cfg.accounts : {};
    const jobs = {};
    for (const j of jobCatalog) {
      const saved = cfg.jobs?.[j.key] || base.jobs[j.key];
      const times = Array.isArray(saved.times)
        ? [...new Set(saved.times.filter((t) => TIME_RE.test(t)))].sort()
        : [...j.defaultTimes];
      jobs[j.key] = { enabled: Boolean(saved.enabled), times };
    }
    cfg.jobs = jobs;
    return cfg;
  };

  let config = normalize(readJson(configFile, null));
  writeJson(configFile, config);
  let state = readJson(stateFile, { lastRuns: {}, done: {} });

  return {
    get: () => config,
    update(patch) {
      const next = { ...config };
      if ("enabled" in patch) next.enabled = Boolean(patch.enabled);
      if (patch.accounts && typeof patch.accounts === "object") {
        next.accounts = { ...config.accounts };
        for (const [k, v] of Object.entries(patch.accounts))
          next.accounts[k] = Boolean(v);
      }
      if (patch.jobs && typeof patch.jobs === "object") {
        next.jobs = { ...config.jobs };
        for (const [k, v] of Object.entries(patch.jobs)) {
          if (!next.jobs[k] || !v || typeof v !== "object") continue;
          next.jobs[k] = { ...next.jobs[k], ...v };
        }
      }
      config = normalize(next);
      writeJson(configFile, config);
      return config;
    },
    state: () => state,
    saveState(mutator) {
      mutator(state);
      writeJson(stateFile, state);
    },
    isAccountEnabled: (roleId) => config.accounts[roleId] !== false,
  };
}
