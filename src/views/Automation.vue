<template>
  <div class="automation-page">
    <PageHeader
      title="自动托管"
      description="服务器每天按时自动登录账号执行日常，不需要开着浏览器"
    >
      <n-button
        type="primary"
        :loading="runningAll"
        :disabled="!loaded"
        title="依次执行所有已开启的活动，本时段已完成的会跳过"
        @click="runAll"
      >
        立即上号
      </n-button>
      <span class="master-label">{{
        config.enabled ? "托管中" : "已关闭"
      }}</span>
      <n-switch
        :value="config.enabled"
        :loading="savingMaster"
        :disabled="!loaded"
        size="large"
        @update:value="setMaster"
      />
    </PageHeader>

    <n-alert v-if="loadError" type="error" style="margin-bottom: 12px">
      {{ loadError }}
    </n-alert>

    <!-- 状态 -->
    <section class="panel status-bar">
      <div class="status-item">
        <span class="status-label">状态</span>
        <span v-if="running" class="status-value running">
          <i class="dot" />正在执行「{{ running.label }}」
        </span>
        <span v-else class="status-value">
          <i class="dot" :class="{ on: config.enabled }" />{{
            config.enabled ? "等待下一次执行" : "托管已关闭，不会自动执行"
          }}
        </span>
      </div>
      <div class="status-item">
        <span class="status-label">服务器时间</span>
        <span class="status-value">{{ serverTime || "-" }}</span>
      </div>
      <div v-if="queue.length" class="status-item">
        <span class="status-label">排队</span>
        <span class="status-value">{{ queueLabels }}</span>
      </div>
      <n-button
        v-if="running"
        size="small"
        type="error"
        ghost
        :loading="stopping"
        @click="stopRunning"
      >
        停止当前执行
      </n-button>
    </section>

    <div class="grid">
      <!-- 活动 -->
      <section class="panel">
        <div class="panel-head">
          <h2>活动</h2>
          <span class="panel-tip"
            >打开的活动会在设定时间自动执行（北京时间）</span
          >
        </div>
        <div class="job-list">
          <div
            v-for="job in catalog"
            :key="job.jobKey"
            class="job-row"
            :class="{ off: !jobCfg(job.jobKey).enabled }"
          >
            <n-switch
              size="small"
              :value="jobCfg(job.jobKey).enabled"
              @update:value="(v) => saveJob(job.jobKey, { enabled: v })"
            />
            <div class="job-main">
              <div class="job-title">
                {{ job.label }}
                <n-tag
                  v-if="doneThisPeriod[job.jobKey]"
                  size="small"
                  type="success"
                  :bordered="false"
                >
                  本时段已完成
                </n-tag>
                <span v-if="nextRuns[job.jobKey]" class="job-next">
                  下次：{{ nextRuns[job.jobKey] }}
                </span>
              </div>
              <div v-if="retries[job.jobKey]" class="job-retry">
                有账号执行中掉线（可能被顶号），{{
                  formatClock(retries[job.jobKey].at)
                }}
                重新上号继续（第 {{ retries[job.jobKey].attempt }} 次）
              </div>
              <div class="job-desc">{{ job.desc }}</div>
              <div class="job-times">
                <n-dynamic-tags
                  size="small"
                  :value="jobCfg(job.jobKey).times"
                  :max="6"
                  @update:value="(v) => saveTimes(job.jobKey, v)"
                >
                  <template #trigger="{ activate, disabled }">
                    <n-button
                      size="tiny"
                      dashed
                      :disabled="disabled"
                      @click="activate()"
                    >
                      + 时间
                    </n-button>
                  </template>
                </n-dynamic-tags>
              </div>
              <div v-if="lastRuns[job.jobKey]" class="job-last">
                上次：{{ formatLastRun(lastRuns[job.jobKey]) }}
              </div>
            </div>
            <n-button
              size="small"
              :disabled="Boolean(running && running.jobKey === job.jobKey)"
              @click="runNow(job)"
            >
              立即执行
            </n-button>
          </div>
        </div>
      </section>

      <div class="side">
        <!-- 账号 -->
        <section class="panel">
          <div class="panel-head">
            <h2>托管账号</h2>
            <n-button
              size="tiny"
              :loading="syncingSettings"
              :disabled="!accounts.length"
              @click="syncDailySettings"
            >
              同步每日任务设置
            </n-button>
          </div>
          <p class="panel-tip block">
            使用服务器上保存的 BIN（与「从服务器同步账号」是同一批）。
            「同步每日任务设置」会把本浏览器里各账号的设置（招募、竞技场、开箱等）带到服务器。
          </p>
          <n-empty
            v-if="loaded && !accounts.length"
            description="服务器上还没有 BIN 账号"
          />
          <div
            v-for="acc in accounts"
            :key="acc.accountKey"
            class="account-row"
          >
            <div class="account-main">
              <div class="account-name">{{ acc.name }}</div>
              <div class="account-sub">
                {{
                  acc.settingsSyncedAt
                    ? `设置已同步 ${formatTime(acc.settingsSyncedAt)}`
                    : "使用默认每日任务设置"
                }}
              </div>
            </div>
            <n-switch
              size="small"
              :value="acc.enabled"
              @update:value="(v) => saveAccount(acc, v)"
            />
          </div>
        </section>

        <!-- 日志 -->
        <section class="panel log-panel">
          <div class="panel-head">
            <h2>执行日志</h2>
            <n-checkbox v-model:checked="onlyImportant" size="small">
              只看重要
            </n-checkbox>
          </div>
          <div ref="logBox" class="log-box">
            <div v-if="!visibleLogs.length" class="log-empty">暂无日志</div>
            <div
              v-for="log in visibleLogs"
              :key="log.seq"
              class="log-line"
              :class="log.type"
            >
              <span class="log-time">{{ log.time }}</span>
              <span class="log-msg">{{ log.message }}</span>
            </div>
          </div>
        </section>
      </div>
    </div>
  </div>
</template>

<script setup>
import { useMessage } from "naive-ui";
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import PageHeader from "@/components/Common/PageHeader.vue";
import { useTokenStore } from "@/stores/tokenStore";

const API = `${import.meta.env.BASE_URL}api/automation`;
const TIME_RE = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const MAX_LOGS = 600;

const message = useMessage();
const tokenStore = useTokenStore();

const loaded = ref(false);
const loadError = ref("");
const config = ref({ enabled: false, jobs: {}, accounts: {} });
const catalog = ref([]);
const accounts = ref([]);
const lastRuns = ref({});
const nextRuns = ref({});
const retries = ref({});
const doneThisPeriod = ref({});
const runningAll = ref(false);
const running = ref(null);
const queue = ref([]);
const serverTime = ref("");
const savingMaster = ref(false);
const stopping = ref(false);
const syncingSettings = ref(false);
const logs = ref([]);
const onlyImportant = ref(false);
const logBox = ref(null);
let lastSeq = 0;
let timer = null;

const api = async (path, options = {}) => {
  const res = await fetch(`${API}${path}`, {
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  if (res.status === 401) throw new Error("需要访问密码（与账号同步相同）");
  if (res.status === 502 || res.status === 504) {
    throw new Error("托管服务未运行，请检查服务器上的 xyzw-automation 服务");
  }
  // 静态托管（如 Cloudflare Pages）会把未匹配的接口路径回落成 index.html，
  // 返回 200 + HTML。此时不能当成成功响应，否则页面看起来“点击无反应”。
  const contentType = res.headers.get("content-type") || "";
  if (!contentType.includes("application/json")) {
    throw new Error(
      "托管服务未运行：仓库已移除 automation 后端，纯前端部署下该功能不可用",
    );
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `请求失败 (${res.status})`);
  return data;
};

const jobCfg = (jobKey) =>
  config.value.jobs?.[jobKey] || { enabled: false, times: [] };

const queueLabels = computed(() =>
  queue.value
    .map((k) => catalog.value.find((j) => j.jobKey === k)?.label || k)
    .join("、"),
);

const visibleLogs = computed(() =>
  onlyImportant.value
    ? logs.value.filter(
        (l) =>
          l.type !== "info" ||
          l.message.startsWith("▶") ||
          l.message.startsWith("■"),
      )
    : logs.value,
);

const formatTime = (iso) =>
  new Date(iso).toLocaleString("zh-CN", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

const formatLastRun = (r) =>
  `${formatTime(r.at)} · ${r.stopped ? "已停止" : r.ok ? "完成" : "出错"} · ${Math.round(r.durationMs / 1000)} 秒`;

const applyState = (s) => {
  config.value = s.config;
  catalog.value = s.catalog;
  accounts.value = s.accounts;
  lastRuns.value = s.lastRuns || {};
  nextRuns.value = s.nextRuns || {};
  retries.value = s.retries || {};
  doneThisPeriod.value = s.doneThisPeriod || {};
  running.value = s.running;
  queue.value = s.queue || [];
  serverTime.value = s.serverTime?.hm || "";
};

const refreshState = async () => {
  try {
    applyState(await api("/state"));
    loaded.value = true;
    loadError.value = "";
  } catch (error) {
    loadError.value = error.message;
  }
};

const refreshLogs = async () => {
  try {
    const { logs: fresh } = await api(`/logs?after=${lastSeq}`);
    if (!fresh.length) return;
    lastSeq = fresh[fresh.length - 1].seq;
    const box = logBox.value;
    const atBottom =
      !box || box.scrollHeight - box.scrollTop - box.clientHeight < 40;
    logs.value = [...logs.value, ...fresh].slice(-MAX_LOGS);
    if (atBottom) {
      await nextTick();
      if (logBox.value) logBox.value.scrollTop = logBox.value.scrollHeight;
    }
  } catch {
    /* 状态请求会提示错误 */
  }
};

const saveConfig = async (patch, okText = "已保存") => {
  try {
    const { config: cfg } = await api("/config", {
      method: "PUT",
      body: JSON.stringify(patch),
    });
    config.value = cfg;
    message.success(okText);
    refreshState();
  } catch (error) {
    message.error(error.message);
  }
};

const setMaster = async (enabled) => {
  savingMaster.value = true;
  await saveConfig({ enabled }, enabled ? "已开启自动托管" : "已关闭自动托管");
  savingMaster.value = false;
};

const saveJob = (jobKey, patch) => saveConfig({ jobs: { [jobKey]: patch } });

const saveTimes = (jobKey, values) => {
  const bad = values.filter((t) => !TIME_RE.test(t.trim()));
  if (bad.length) {
    message.warning(
      `时间格式应为 HH:mm（如 06:30），已忽略：${bad.join("、")}`,
    );
  }
  const times = [
    ...new Set(values.map((t) => t.trim()).filter((t) => TIME_RE.test(t))),
  ];
  saveJob(jobKey, { times });
};

const saveAccount = (acc, enabled) =>
  saveConfig({ accounts: { [acc.accountKey]: enabled } });

const formatClock = (iso) =>
  new Date(iso).toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

/** 立即上号：执行所有已开启、本时段未完成的活动 */
const runAll = async () => {
  runningAll.value = true;
  try {
    const { queued, skipped } = await api("/run-all", { method: "POST" });
    if (queued.length) {
      message.success(
        `开始上号执行 ${queued.length} 项${skipped.length ? `，跳过已完成 ${skipped.length} 项` : ""}`,
      );
    } else {
      message.info(
        skipped.length ? "已开启的活动本时段都已完成" : "没有已开启的活动",
      );
    }
    refreshState();
  } catch (error) {
    message.error(error.message);
  } finally {
    runningAll.value = false;
  }
};

const runNow = async (job) => {
  try {
    const { queued } = await api("/run", {
      method: "POST",
      body: JSON.stringify({ job: job.jobKey }),
    });
    message.info(
      queued ? `已开始「${job.label}」` : `「${job.label}」已在执行或排队中`,
    );
    refreshState();
  } catch (error) {
    message.error(error.message);
  }
};

const stopRunning = async () => {
  stopping.value = true;
  try {
    await api("/stop", { method: "POST" });
    message.info("已请求停止，当前步骤完成后结束");
  } catch (error) {
    message.error(error.message);
  } finally {
    stopping.value = false;
  }
};

/** 按 roleId 找到本浏览器里的同一账号，读取它的每日任务设置 */
const syncDailySettings = async () => {
  syncingSettings.value = true;
  try {
    const payload = {};
    for (const acc of accounts.value) {
      if (!acc.roleId) continue;
      const idInName = new RegExp(`(?:^|\\D)${acc.roleId}(?:\\D|$)`);
      const local = tokenStore.gameTokens.find(
        (t) =>
          String(t.roleId ?? "") === acc.roleId || idInName.test(t.name || ""),
      );
      const raw = local && localStorage.getItem(`daily-settings:${local.id}`);
      if (raw) {
        try {
          payload[acc.roleId] = JSON.parse(raw);
        } catch {
          /* ignore broken entry */
        }
      }
    }
    if (!Object.keys(payload).length) {
      message.warning(
        "本浏览器里没有这些账号的每日任务设置（在批量日常 → 账号设置里保存后再同步），服务器会使用默认设置",
      );
      return;
    }
    const { synced } = await api("/daily-settings", {
      method: "PUT",
      body: JSON.stringify(payload),
    });
    message.success(`已同步 ${synced.length} 个账号的设置`);
    refreshState();
  } catch (error) {
    message.error(error.message);
  } finally {
    syncingSettings.value = false;
  }
};

onMounted(async () => {
  await refreshState();
  await refreshLogs();
  timer = setInterval(() => {
    refreshState();
    refreshLogs();
  }, 4000);
});

onBeforeUnmount(() => clearInterval(timer));
</script>

<style scoped lang="scss">
.panel {
  background: var(--bg-primary);
  border: 1px solid var(--border-light);
  border-radius: 10px;
  padding: 16px;
}

.master-label {
  font-size: 14px;
  color: var(--text-secondary);
}

.status-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px 28px;
  margin-bottom: 16px;
  padding: 12px 16px;
}

.status-item {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 14px;
}

.status-label {
  color: var(--text-tertiary);
}

.status-value {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--text-primary);

  &.running {
    color: var(--primary-color);
    font-weight: 500;
  }
}

.dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--text-disabled);

  &.on {
    background: var(--success-color);
  }

  .running & {
    background: var(--primary-color);
    animation: blink 1.2s infinite;
  }
}

@keyframes blink {
  50% {
    opacity: 0.3;
  }
}

.grid {
  display: grid;
  grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
  gap: 16px;
  align-items: start;
}

.side {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
}

.panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;

  h2 {
    margin: 0;
    font-size: 15px;
    font-weight: 600;
    color: var(--text-primary);
  }
}

.panel-tip {
  font-size: 12px;
  color: var(--text-tertiary);

  &.block {
    margin: 0 0 8px;
    line-height: 1.6;
  }
}

.job-list {
  display: flex;
  flex-direction: column;
}

.job-row {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 12px 0;
  border-top: 1px solid var(--border-light);

  &:first-child {
    border-top: none;
  }

  &.off .job-main {
    opacity: 0.6;
  }

  > .n-switch {
    margin-top: 2px;
  }
}

.job-main {
  flex: 1;
  min-width: 0;
}

.job-title {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 4px 10px;
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary);
}

.job-retry {
  margin-top: 4px;
  font-size: 12px;
  color: var(--warning-color);
}

.job-next {
  font-size: 12px;
  font-weight: 400;
  color: var(--primary-color);
}

.job-desc {
  margin: 2px 0 6px;
  font-size: 12px;
  color: var(--text-tertiary);
}

.job-last {
  margin-top: 6px;
  font-size: 12px;
  color: var(--text-tertiary);
}

.account-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 0;
  border-top: 1px solid var(--border-light);
}

.account-main {
  flex: 1;
  min-width: 0;
}

.account-name {
  font-size: 14px;
  color: var(--text-primary);
  overflow-wrap: anywhere;
}

.account-sub {
  font-size: 12px;
  color: var(--text-tertiary);
}

.log-box {
  height: 360px;
  overflow-y: auto;
  padding: 8px 10px;
  border-radius: 6px;
  background: var(--bg-secondary);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
  line-height: 1.6;
}

.log-empty {
  color: var(--text-tertiary);
}

.log-line {
  display: flex;
  gap: 8px;
  color: var(--text-secondary);

  &.success {
    color: var(--success-color);
  }

  &.warning {
    color: var(--warning-color);
  }

  &.error {
    color: var(--error-color);
  }
}

.log-time {
  flex-shrink: 0;
  color: var(--text-tertiary);
}

.log-msg {
  overflow-wrap: anywhere;
}

@media (max-width: 1023px) {
  .grid {
    grid-template-columns: 1fr;
  }

  .log-box {
    height: 300px;
  }
}

@media (max-width: 640px) {
  .job-row {
    flex-wrap: wrap;

    > .n-button {
      margin-left: 40px;
    }
  }
}
</style>
