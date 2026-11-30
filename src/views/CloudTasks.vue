<template>
  <div class="cloud-tasks-page">
    <h2 class="page-title">☁️ 云端定时任务管理</h2>
    <p class="page-desc">
      通过 Railway 后端 7×24 小时自动执行游戏任务，无需本地电脑运行
    </p>

    <!-- 同步区域 -->
    <div class="sync-section">
      <div class="sync-info">
        <span class="sync-badge">{{ localTokenCount }}</span>
        <span>本地角色 token</span>
      </div>
      <n-button
        type="success"
        size="large"
        :loading="syncingTokens"
        @click="handleSyncTokens"
      >
        <template #icon><NIcon><SyncOutline /></NIcon></template>
        一键同步 Token 到云端
      </n-button>
      <n-button
        type="primary"
        size="large"
        :loading="refreshing"
        @click="loadAll"
      >
        <template #icon><NIcon><RefreshOutline /></NIcon></template>
        刷新
      </n-button>
    </div>

    <!-- 统计概览 -->
    <div class="stats-grid">
      <div class="stat-card">
        <div class="stat-value">{{ tasks.length }}</div>
        <div class="stat-label">定时任务总数</div>
      </div>
      <div class="stat-card enabled">
        <div class="stat-value">{{ enabledCount }}</div>
        <div class="stat-label">已启用</div>
      </div>
      <div class="stat-card recent">
        <div class="stat-value">{{ recentLogs.length }}</div>
        <div class="stat-label">最近日志</div>
      </div>
    </div>

    <!-- 任务列表 -->
    <n-card>
      <template #header>
        <div class="card-header">
          <span>📋 定时任务列表</span>
          <n-button type="primary" size="small" @click="openCreateDialog">
            <template #icon><NIcon><Add /></NIcon></template>
            新建定时任务
          </n-button>
        </div>
      </template>

      <n-data-table
        :columns="taskColumns"
        :data="tasks"
        :loading="refreshing"
        row-key="id"
        size="medium"
        :pagination="false"
      >
        <!-- 任务名 -->
        <template #name="{ row }">
          <div class="task-name-cell">
            <n-tag v-if="row.enabled" type="success" size="small">启用</n-tag>
            <n-tag v-else type="default" size="small">禁用</n-tag>
            <span class="task-name">{{ row.name }}</span>
          </div>
        </template>

        <!-- 执行的任务类型 -->
        <template #selected_tasks="{ row }">
          <div class="task-tags">
            <n-tag
              v-for="t in parseSelectedTasks(row.selected_tasks)"
              :key="t"
              size="small"
              type="info"
            >
              {{ taskDefLabels[t] || t }}
            </n-tag>
          </div>
        </template>

        <!-- Cron 表达式 -->
        <template #cron_expr="{ row }">
          <code class="cron-code">{{ row.cron_expr || row.cron_expression }}</code>
        </template>

        <!-- Token 数量 -->
        <template #tokenIds="{ row }">
          <span>{{ parseTokenIds(row.tokenIds).length }} 个角色</span>
        </template>

        <!-- 操作 -->
        <template #actions="{ row }">
          <n-space>
            <n-button size="small" type="primary" @click="runTask(row)">
              立即执行
            </n-button>
            <n-button size="small" @click="toggleEnable(row)">
              {{ row.enabled ? '禁用' : '启用' }}
            </n-button>
            <n-button size="small" type="info" @click="openEditDialog(row)">
              编辑
            </n-button>
            <n-popconfirm @positive-click="deleteTask(row)">
              <n-button size="small" type="error">删除</n-button>
              <template #trigger>
                <n-button size="small" type="error" quaternary>删除</n-button>
              </template>
              确认删除？
            </n-popconfirm>
          </n-space>
        </template>
      </n-data-table>

      <div v-if="tasks.length === 0 && !refreshing" class="empty-tip">
        暂无定时任务，点右上角"新建定时任务"添加
      </div>
    </n-card>

    <!-- 执行日志 -->
    <n-card title="📋 最近执行日志" class="logs-card">
      <n-data-table
        :columns="logColumns"
        :data="recentLogs"
        :loading="loadingLogs"
        row-key="id"
        size="small"
        :pagination="{ pageSize: 20 }"
      >
        <template #status="{ row }">
          <n-tag :type="row.status === 'success' ? 'success' : 'error'" size="small">
            {{ row.status === 'success' ? '成功' : '失败' }}
          </n-tag>
        </template>
      </n-data-table>

      <div v-if="recentLogs.length === 0 && !loadingLogs" class="empty-tip">
        暂无执行日志
      </div>
    </n-card>

    <!-- 新建/编辑对话框 -->
    <n-modal
      v-model:show="dialogVisible"
      :title="editingTask ? '编辑定时任务' : '新建定时任务'"
      preset="dialog"
      style="width: 640px"
      :mask-closable="false"
    >
      <n-form :model="form" label-placement="left" label-width="120px">
        <n-form-item label="任务名称">
          <n-input v-model:value="form.name" placeholder="如：每日签到+邮件" />
        </n-form-item>

        <n-form-item label="执行任务">
          <n-select
            v-model:value="form.selected_tasks"
            multiple
            :options="taskDefOptions"
            placeholder="选择要自动执行的游戏功能"
          />
        </n-form-item>

        <n-form-item label="Cron 表达式">
          <div class="cron-input-wrap">
            <n-input v-model:value="form.cron_expr" placeholder="如：0 8 * * *" />
            <div class="cron-presets">
              <n-tag
                v-for="p in cronPresets"
                :key="p.expr"
                size="small"
                class="preset-tag"
                @click="form.cron_expr = p.expr"
              >
                {{ p.label }}
              </n-tag>
            </div>
          </div>
        </n-form-item>

        <n-form-item label="执行角色">
          <n-select
            v-model:value="form.tokenIds"
            multiple
            :options="tokenOptions"
            placeholder="选择哪些角色执行此任务"
          />
        </n-form-item>

        <n-form-item label="启用">
          <n-switch v-model:value="form.enabled" />
        </n-form-item>
      </n-form>

      <template #action>
        <n-space justify="end">
          <n-button @click="dialogVisible = false">取消</n-button>
          <n-button type="primary" :loading="saving" @click="saveTask">
            保存
          </n-button>
        </n-space>
      </template>
    </n-modal>
  </div>
</template>

<script setup>
import { computed, onMounted, ref, h } from "vue";
import { NButton, NIcon, NModal, NForm, NFormItem, NInput, NSelect, NSwitch, NTag, NSpace, NPopconfirm, NCard, useMessage } from "naive-ui";
import { SyncOutline, RefreshOutline, Add } from "@vicons/ionicons5";
import { NDataTable } from "naive-ui";
import { useLocalTokenStore } from "@/stores/localTokenManager";
import {
  syncTokensToCloud,
  fetchCloudTasks,
  runCloudTask,
  fetchCloudLogs,
  RAILWAY_API_BASE,
  API_KEY,
} from "@/utils/syncToCloud.js";

const message = useMessage();
const localTokenStore = useLocalTokenStore();

// ========== 状态 ==========
const refreshing = ref(false);
const syncingTokens = ref(false);
const loadingLogs = ref(false);
const saving = ref(false);
const tasks = ref([]);
const recentLogs = ref([]);
const editingTask = ref(null);
const dialogVisible = ref(false);
const form = ref({
  name: "",
  selected_tasks: [],
  cron_expr: "",
  tokenIds: [],
  enabled: true,
});

// ========== 数据映射 ==========
// 任务定义（后端 TASK_DEFINITIONS 的前端镜像）
const TASK_DEFINITIONS = {
  signIn: "签到",
  claimHangup: "领取挂机奖励",
  claimDaily: "领取日常奖励",
  claimDailyPoint: "领取每日积分",
  climbTower: "爬塔领奖励",
  climbWeirdTower: "怪异塔",
  arenaFight: "竞技场",
  claimMail: "领取邮件附件",
  legacyHangup: "功法挂机",
  heroRecruit: "武将招募",
  studyGame: "学习问答",
  genieSweep: "灯神",
  openBox: "开箱",
  legionSignIn: "军团签到",
  bossTower: "咸王宝库",
  mergeBox: "合并魔盒",
  dailyBundle: "一键日常",
};

const taskDefLabels = TASK_DEFINITIONS;
const taskDefOptions = Object.entries(TASK_DEFINITIONS).map(([key, label]) => ({
  label,
  value: key,
}));

const cronPresets = [
  { label: "每天08:00", expr: "0 8 * * *" },
  { label: "每天12:00", expr: "0 12 * * *" },
  { label: "每天20:00", expr: "0 20 * * *" },
  { label: "每6小时", expr: "0 */6 * * *" },
  { label: "每小时", expr: "0 * * * *" },
];

const localTokenCount = computed(
  () => Object.keys(localTokenStore.gameTokens).length,
);

const enabledCount = computed(() => tasks.value.filter((t) => t.enabled).length);

const tokenOptions = computed(() =>
  Object.values(localTokenStore.gameTokens).map((t) => ({
    label: `${t.roleName || t.name || t.roleId} (${t.server || ""})`,
    value: String(t.roleId),
  })),
);

// ========== 工具函数 ==========
function parseSelectedTasks(val) {
  if (!val) return [];
  if (Array.isArray(val)) return val;
  if (typeof val === "string") {
    try {
      return JSON.parse(val);
    } catch {
      return val.split(",").filter(Boolean);
    }
  }
  return [];
}

function parseTokenIds(val) {
  if (!val) return [];
  if (Array.isArray(val)) return val;
  if (typeof val === "string") {
    try {
      return JSON.parse(val);
    } catch {
      return val.split(",").filter(Boolean);
    }
  }
  return [];
}

// ========== 列定义 ==========
const taskColumns = [
  { title: "任务名", key: "name", width: 180 },
  { title: "执行任务", key: "selected_tasks", width: 280 },
  { title: "Cron", key: "cron_expr", width: 140 },
  { title: "角色", key: "tokenIds", width: 120 },
  { title: "操作", key: "actions", width: 320, fixed: "right" },
];

const logColumns = [
  { title: "时间", key: "created_at", width: 180 },
  { title: "任务", key: "task_name", width: 120 },
  { title: "角色", key: "token_name", width: 120 },
  { title: "命令", key: "command", width: 200 },
  { title: "状态", key: "status", width: 80 },
  { title: "消息", key: "message" },
];

// ========== 操作 ==========
async function loadAll() {
  refreshing.value = true;
  loadingLogs.value = true;
  try {
    tasks.value = await fetchCloudTasks();
  } catch (e) {
    message.error(`拉取任务失败: ${e.message}`);
  } finally {
    refreshing.value = false;
  }
  try {
    recentLogs.value = await fetchCloudLogs(50);
  } catch (e) {
    // 日志失败不影响主流程
  } finally {
    loadingLogs.value = false;
  }
}

async function handleSyncTokens() {
  const count = Object.keys(localTokenStore.gameTokens).length;
  if (count === 0) {
    message.warning("本地没有 token，先在 Token 管理里添加吧");
    return;
  }
  syncingTokens.value = true;
  try {
    const result = await syncTokensToCloud(localTokenStore.gameTokens);
    message.success(`已同步 ${result.synced} 个 token 到云端 ✅`);
  } catch (e) {
    message.error(`同步失败: ${e.message}`);
  } finally {
    syncingTokens.value = false;
  }
}

function openCreateDialog() {
  editingTask.value = null;
  form.value = {
    name: "",
    selected_tasks: ["dailyBundle"],
    cron_expr: "0 8 * * *",
    tokenIds: Object.values(localTokenStore.gameTokens).map((t) => String(t.roleId)),
    enabled: true,
  };
  dialogVisible.value = true;
}

function openEditDialog(row) {
  editingTask.value = row;
  form.value = {
    name: row.name || "",
    selected_tasks: parseSelectedTasks(row.selected_tasks),
    cron_expr: row.cron_expr || row.cron_expression || "",
    tokenIds: parseTokenIds(row.tokenIds),
    enabled: row.enabled ?? true,
  };
  dialogVisible.value = true;
}

async function saveTask() {
  if (!form.value.name.trim()) {
    message.warning("请填写任务名称");
    return;
  }
  if (!form.value.selected_tasks || form.value.selected_tasks.length === 0) {
    message.warning("请选择要执行的任务");
    return;
  }
  if (!form.value.cron_expr.trim()) {
    message.warning("请填写 Cron 表达式");
    return;
  }
  if (!form.value.tokenIds || form.value.tokenIds.length === 0) {
    message.warning("请选择至少一个角色");
    return;
  }

  saving.value = true;
  try {
    const body = {
      name: form.value.name.trim(),
      selected_tasks: JSON.stringify(form.value.selected_tasks),
      cron_expr: form.value.cron_expr.trim(),
      tokenIds: JSON.stringify(form.value.tokenIds),
      enabled: form.value.enabled,
    };

    const headers = { "Content-Type": "application/json", "x-api-key": API_KEY };

    let res;
    if (editingTask.value) {
      res = await fetch(`${RAILWAY_API_BASE}/tasks/${editingTask.value.id}`, {
        method: "PATCH",
        headers,
        body: JSON.stringify(body),
      });
    } else {
      res = await fetch(`${RAILWAY_API_BASE}/tasks`, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
      });
    }

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || `保存失败: ${res.status}`);
    }

    message.success(editingTask.value ? "已更新" : "已创建");
    dialogVisible.value = false;
    await loadAll();
  } catch (e) {
    message.error(e.message);
  } finally {
    saving.value = false;
  }
}

async function deleteTask(row) {
  const headers = { "x-api-key": API_KEY };
  const res = await fetch(`${RAILWAY_API_BASE}/tasks/${row.id}`, {
    method: "DELETE",
    headers,
  });
  if (!res.ok) {
    message.error("删除失败");
    return;
  }
  message.success("已删除");
  await loadAll();
}

async function toggleEnable(row) {
  const headers = { "Content-Type": "application/json", "x-api-key": API_KEY };
  const res = await fetch(`${RAILWAY_API_BASE}/tasks/${row.id}`, {
    method: "PATCH",
    headers,
    body: JSON.stringify({ enabled: !row.enabled }),
  });
  if (!res.ok) {
    message.error("操作失败");
    return;
  }
  message.success(row.enabled ? "已禁用" : "已启用");
  await loadAll();
}

async function runTask(row) {
  try {
    await runCloudTask(row.id);
    message.success("已触发执行，稍后查看日志");
    setTimeout(loadAll, 2000);
  } catch (e) {
    message.error(`触发失败: ${e.message}`);
  }
}

onMounted(loadAll);
</script>

<style scoped>
.cloud-tasks-page {
  padding: 16px;
  max-width: 1200px;
  margin: 0 auto;
}
.page-title {
  font-size: 22px;
  margin: 0 0 4px;
}
.page-desc {
  color: #666;
  margin: 0 0 16px;
  font-size: 14px;
}

.sync-section {
  display: flex;
  gap: 12px;
  align-items: center;
  margin-bottom: 20px;
  padding: 12px 16px;
  background: #f5f9ff;
  border-radius: 8px;
  border: 1px solid #d0e3ff;
}
.sync-info {
  display: flex;
  align-items: center;
  gap: 8px;
  color: #333;
  font-size: 14px;
}
.sync-badge {
  background: #18a058;
  color: white;
  padding: 2px 10px;
  border-radius: 12px;
  font-weight: bold;
}

.stats-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 12px;
  margin-bottom: 20px;
}
.stat-card {
  background: white;
  border: 1px solid #eee;
  border-radius: 8px;
  padding: 16px;
  text-align: center;
}
.stat-card.enabled .stat-value {
  color: #18a058;
}
.stat-card.recent .stat-value {
  color: #2080f0;
}
.stat-value {
  font-size: 28px;
  font-weight: bold;
  color: #333;
}
.stat-label {
  font-size: 13px;
  color: #888;
  margin-top: 4px;
}

.task-name-cell {
  display: flex;
  align-items: center;
  gap: 6px;
}
.task-name {
  font-weight: 500;
}

.task-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.cron-code {
  background: #f5f5f5;
  padding: 2px 6px;
  border-radius: 3px;
  font-size: 13px;
}

.cron-input-wrap {
  display: flex;
  flex-direction: column;
  gap: 6px;
  width: 100%;
}
.cron-presets {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.preset-tag {
  cursor: pointer;
  user-select: none;
}
.preset-tag:hover {
  background: #e0e0e0;
}

.empty-tip {
  text-align: center;
  color: #999;
  padding: 24px;
  font-size: 14px;
}

.logs-card {
  margin-top: 16px;
}
</style>
