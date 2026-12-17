<template>
  <div class="dashboard-page">
    <PageHeader title="首页" :description="currentDate" />

    <!-- 当前账号 -->
    <section class="panel account-panel">
      <div class="account-main">
        <n-avatar
          round
          :size="52"
          :src="tokenStore.selectedToken?.avatar || '/icons/xiaoyugan.png'"
          fallback-src="/icons/xiaoyugan.png"
        />
        <div class="account-info">
          <div class="account-name">
            {{ tokenStore.selectedToken?.name || "未选择账号" }}
          </div>
          <div class="account-meta">
            <span v-if="tokenStore.selectedToken?.server" class="meta-item">
              {{ tokenStore.selectedToken.server }}
            </span>
            <span class="meta-item status" :class="connectionStatus">
              <i class="dot" />{{ connectionText }}
            </span>
            <span class="meta-item"
              >共 {{ tokenStore.gameTokens.length }} 个账号</span
            >
          </div>
        </div>
      </div>
      <div class="account-actions">
        <n-button type="primary" @click="openGame">
          <template #icon><n-icon :component="GameController" /></template>
          打开游戏
        </n-button>
        <n-button @click="router.push('/admin/game-features')">
          游戏功能
        </n-button>
        <n-button @click="handleManageTokens">管理账号</n-button>
      </div>
    </section>

    <!-- 常用入口 -->
    <h2 class="section-title">常用入口</h2>
    <div class="shortcut-grid">
      <button
        v-for="action in quickActions"
        :key="action.id"
        type="button"
        class="panel shortcut"
        @click="handleQuickAction(action)"
      >
        <span class="shortcut-icon">
          <n-icon :component="action.icon" />
        </span>
        <span class="shortcut-text">
          <span class="shortcut-title">{{ action.title }}</span>
          <span class="shortcut-desc">{{ action.description }}</span>
        </span>
        <n-icon :component="ChevronForward" class="shortcut-arrow" />
      </button>
    </div>
  </div>
</template>

<script setup>
import {
  Add,
  Archive,
  ArrowUpCircle,
  ChevronForward,
  Cube,
  GameController,
  Layers,
} from "@vicons/ionicons5";
import lz4 from "lz4js";
import { useMessage } from "naive-ui";
import { computed, onMounted, ref } from "vue";
import { useRouter } from "vue-router";
import PageHeader from "@/components/Common/PageHeader.vue";
import useIndexedDB from "@/hooks/useIndexedDB";
import { useTokenStore } from "@/stores/tokenStore";

const router = useRouter();
const message = useMessage();
const tokenStore = useTokenStore();
const { getArrayBuffer, storeArrayBuffer, deleteArrayBuffer } = useIndexedDB();

// ============ BIN 格式转换 ============

function extractKey(bytes) {
  return (
    (((bytes[2] >> 6) & 1) << 7) |
    (((bytes[2] >> 4) & 1) << 6) |
    (((bytes[2] >> 2) & 1) << 5) |
    ((bytes[2] & 1) << 4) |
    (((bytes[3] >> 6) & 1) << 3) |
    (((bytes[3] >> 4) & 1) << 2) |
    (((bytes[3] >> 2) & 1) << 1) |
    (bytes[3] & 1)
  );
}

function encodeKey(bytes, r) {
  bytes[2] =
    (bytes[2] & 0b10101010) |
    (((r >> 7) & 1) << 6) |
    (((r >> 6) & 1) << 4) |
    (((r >> 5) & 1) << 2) |
    ((r >> 4) & 1);
  bytes[3] =
    (bytes[3] & 0b10101010) |
    (((r >> 3) & 1) << 6) |
    (((r >> 2) & 1) << 4) |
    (((r >> 1) & 1) << 2) |
    (r & 1);
}

function xDecrypt(buf) {
  const e = new Uint8Array(buf);
  const t = extractKey(e);
  const out = new Uint8Array(e);
  for (let n = out.length; --n >= 4;) out[n] ^= t;
  return out.subarray(4);
}

function lxEncrypt(plain) {
  const compressed = lz4.compress(plain);
  const out = new Uint8Array(compressed.length);
  out.set(compressed);
  const r = 2 + ~~(Math.random() * 248);
  for (let n = Math.min(out.length, 100); --n >= 0;) out[n] ^= r;
  out[0] = 112;
  out[1] = 108;
  encodeKey(out, r);
  return out;
}

function convertBinToLx(buf) {
  const e = new Uint8Array(buf);
  if (e.length > 4 && e[0] === 112 && e[1] === 108) return e;
  if (e.length > 4 && e[0] === 112 && e[1] === 120) {
    const plain = xDecrypt(e);
    return lxEncrypt(plain);
  }
  return e;
}

const openGame = async () => {
  const token = tokenStore.selectedToken;
  if (!token) {
    message.warning("请先选择一个Token");
    return;
  }
  let binData = await getArrayBuffer(token.id);
  if (!binData && token.name) {
    // 旧版本按账号名存储 BIN，找到后迁移到账号 ID 下（与刷新 Token 的逻辑一致）
    binData = await getArrayBuffer(token.name);
    if (binData) {
      try {
        await storeArrayBuffer(token.id, binData);
        await deleteArrayBuffer(token.name);
      } catch (error) {
        console.warn("迁移BIN数据失败:", error);
      }
    }
  }
  if (!binData) {
    message.error(
      "未找到该Token的BIN数据：手动/URL导入的账号没有BIN，请用BIN文件、微信扫码或手机号重新导入",
    );
    return;
  }
  const converted = convertBinToLx(binData);
  const hex = Array.from(converted)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  localStorage.setItem(`bin_data_${token.id}`, hex);
  localStorage.setItem("current_bin_id", token.id);
  let binList = [];
  try {
    binList = JSON.parse(localStorage.getItem("bin_file_list") || "[]");
  } catch (e) {}
  if (!binList.find((i) => i.id === token.id)) {
    binList.push({
      id: token.id,
      name: token.name || "Token",
      byteLength: binData.byteLength,
      size: `${(binData.byteLength / 1024).toFixed(1)} KB`,
      order: binList.length,
    });
    localStorage.setItem("bin_file_list", JSON.stringify(binList));
  }
  router.push("/game");
};

// 响应式数据
// const recentActivities = ref([]);

// 计算属性
const currentDate = computed(() => {
  return new Date().toLocaleDateString("zh-CN", {
    year: "numeric",
    month: "long",
    day: "numeric",
    weekday: "long",
  });
});

const quickActions = ref([
  {
    id: 1,
    icon: Cube,
    title: "游戏功能",
    description: "当前账号的日常、俱乐部、活动等功能",
    action: "game-features",
  },
  {
    id: 2,
    icon: Layers,
    title: "批量日常",
    description: "多个账号批量做日常、定时任务",
    action: "batch-daily-tasks",
  },
  {
    id: 3,
    icon: ArrowUpCircle,
    title: "主线推关",
    description: "批量推主线关卡",
    action: "pushing-levels",
  },
  {
    id: 4,
    icon: Add,
    title: "添加账号",
    description: "扫码、手机号或 BIN 文件导入账号",
    action: "add-token",
  },
  {
    id: 5,
    icon: Archive,
    title: "备份恢复",
    description: "导出或恢复全部账号与配置",
    action: "backup",
  },
]);

// 当前账号连接状态
const connectionStatus = computed(() => {
  const id = tokenStore.selectedToken?.id;
  return id
    ? tokenStore.getWebSocketStatus(id) || "disconnected"
    : "disconnected";
});
const connectionText = computed(
  () =>
    ({
      connected: "已连接",
      connecting: "连接中",
      error: "连接失败",
    })[connectionStatus.value] || "未连接",
);

const handleManageTokens = () => {
  // 降噪
  /* 当前Token状态:
    hasTokens: tokenStore.hasTokens,
    selectedToken: tokenStore.selectedToken?.name,
    tokenCount: tokenStore.gameTokens.length
  */

  try {
    router.push("/tokens");
    // 降噪
  } catch (error) {
    console.error("❌ 导航失败:", error);
    message.error("导航到Token管理页面失败");
  }
};

const handleQuickAction = (action) => {
  switch (action.action) {
    case "open-game":
      openGame();
      break;
    case "game-features":
      router.push("/admin/game-features");
      break;
    case "add-token":
      handleManageTokens();
      break;
    case "execute-tasks":
      router.push("/admin/game-features");
      break;
    case "websocket-test":
      router.push("/websocket-test");
      break;
    case "open-settings":
      router.push("/admin/profile");
      break;
    case "batch-daily-tasks":
      router.push("/admin/batch-daily-tasks");
      break;
    case "pushing-levels":
      router.push("/admin/PushingLevels");
      break;
    case "backup":
      router.push("/admin/backup");
      break;
  }
};

/*
const getActivityIcon = (type) => {
  switch (type) {
    case "success":
      return CheckmarkCircle;
    case "warning":
      return Time;
    case "info":
    default:
      return Cube;
  }
};

const formatTime = (timestamp) => {
  const diff = Date.now() - timestamp;
  const minutes = Math.floor(diff / (1000 * 60));
  const hours = Math.floor(diff / (1000 * 60 * 60));
  const days = Math.floor(diff / (1000 * 60 * 60 * 24));

  if (days > 0) {
    return `${days}天前`;
  } else if (hours > 0) {
    return `${hours}小时前`;
  } else if (minutes > 0) {
    return `${minutes}分钟前`;
  } else {
    return "刚刚";
  }
};
*/

// 生命周期
onMounted(async () => {
  // 确保有Token
  if (!tokenStore.hasTokens) {
    router.push("/tokens");
    return;
  }

  // 初始化Token数据
  tokenStore.initTokenStore();
});
</script>

<style scoped lang="scss">
.panel {
  background: var(--bg-primary);
  border: 1px solid var(--border-light);
  border-radius: 10px;
}

.account-panel {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 16px;
  padding: 20px;
}

.account-main {
  display: flex;
  align-items: center;
  gap: 14px;
  min-width: 0;
}

.account-info {
  min-width: 0;
}

.account-name {
  font-size: 18px;
  font-weight: 600;
  color: var(--text-primary);
  overflow-wrap: anywhere;
}

.account-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 14px;
  margin-top: 4px;
  font-size: 13px;
  color: var(--text-tertiary);
}

.status {
  display: inline-flex;
  align-items: center;
  gap: 6px;

  .dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--text-disabled);
  }

  &.connected .dot {
    background: var(--success-color);
  }

  &.connecting .dot {
    background: var(--warning-color);
  }

  &.error .dot {
    background: var(--error-color);
  }
}

.account-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.section-title {
  margin: 24px 0 12px;
  font-size: 15px;
  font-weight: 600;
  color: var(--text-secondary);
}

.shortcut-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: 12px;
}

.shortcut {
  display: flex;
  align-items: center;
  gap: 14px;
  width: 100%;
  padding: 16px;
  text-align: left;
  cursor: pointer;
  transition:
    border-color var(--transition-fast),
    box-shadow var(--transition-fast);

  &:hover {
    border-color: var(--primary-color);
    box-shadow: var(--shadow-light);
  }
}

.shortcut-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 40px;
  height: 40px;
  border-radius: 8px;
  font-size: 20px;
  background: var(--primary-color-light);
  color: var(--primary-color);
}

.shortcut-text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.shortcut-title {
  font-size: 15px;
  font-weight: 600;
  color: var(--text-primary);
}

.shortcut-desc {
  font-size: 13px;
  color: var(--text-tertiary);
}

.shortcut-arrow {
  flex-shrink: 0;
  color: var(--text-tertiary);
}

@media (max-width: 640px) {
  .account-panel {
    padding: 16px;
  }

  .account-actions {
    width: 100%;

    .n-button {
      flex: 1;
    }
  }

  .shortcut-grid {
    grid-template-columns: 1fr;
  }
}
</style>
