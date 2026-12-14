<template>
  <div class="game-player">
    <div class="top-bar">
      <button class="back-btn" @click="goBack">← 返回</button>
      <div class="status-area">
        <span v-if="updateAvailable" class="update-badge" @click="refreshGame">
          🔄 检测到新版本,点击刷新
        </span>
        <span v-else-if="versionChecked" class="version-ok">
          ✅ 已是最新版 ({{ localVersion }})
        </span>
        <span v-else class="version-checking">
          ⏳ 检查更新中...
        </span>
      </div>
      <button class="refresh-btn" @click="refreshGame" title="强制刷新游戏">
        🔄 刷新
      </button>
    </div>

    <div class="iframe-wrapper">
      <iframe
        v-if="gameSrc"
        ref="gameFrame"
        :key="frameKey"
        :src="gameSrc"
        class="game-iframe"
        allow="fullscreen; autoplay; clipboard-read; clipboard-write"
      />
    </div>
  </div>
</template>

<script setup>
import { ref, onMounted, computed } from "vue";
import { useRouter } from "vue-router";

const router = useRouter();

// ========== Cache-busting: 每次加载都是新 URL ==========
const frameKey = ref(Date.now());
const localVersion = ref("");
const serverVersion = ref("");
const versionChecked = ref(false);
const updateAvailable = ref(false);

const gameSrc = computed(() => {
  const base = `${import.meta.env.BASE_URL}game/index.html`;
  // 加时间戳强制绕过浏览器/Cloudflare 缓存
  return `${base}?t=${frameKey.value}`;
});

// ========== 版本检测 ==========
async function checkVersion() {
  versionChecked.value = false;
  try {
    // 1. 拿本地 main.js hash 作为版本标识
    const localResp = await fetch(
      `${import.meta.env.BASE_URL}game/main.2a00e.js?t=${frameKey.value}`,
    );
    const localText = await localResp.text();
    const localHash = await simpleHash(localText);
    localVersion.value = localHash.slice(0, 10);

    // 2. 对比官方 CDN 的日常任务配置版本号(近似判断游戏是否更新)
    // 游戏版本更新时,日常任务配置通常也会同时更新
    const versionResp = await fetch(
      "https://xxz-xyzw-res.hortorgames.com/data/version.json",
      { cache: "no-store" },
    );
    if (versionResp.ok) {
      const { version: remoteVer } = await versionResp.json();
      serverVersion.value = remoteVer;

      // 3. 拿上次本地记录的版本对比
      const lastLocalVer = localStorage.getItem("xyzw_game_main_hash");
      const lastServerVer = localStorage.getItem("xyzw_server_version");

      if (lastServerVer && lastServerVer !== remoteVer) {
        // 官方配置版本变了 → 很可能游戏也更新了
        updateAvailable.value = true;
      }

      // 保存当前版本
      localStorage.setItem("xyzw_game_main_hash", localHash);
      localStorage.setItem("xyzw_server_version", remoteVer);
    }
  } catch (e) {
    // 版本检测失败不影响游戏加载
    console.warn("版本检测失败:", e.message);
  }
  versionChecked.value = true;
}

// 简单字符串 hash(FNV-1a 变体)
async function simpleHash(str) {
  let hash = 0;
  const chunkSize = 1024 * 1024;
  for (let i = 0; i < str.length; i += chunkSize) {
    const chunk = str.substring(i, i + chunkSize);
    for (let j = 0; j < chunk.length; j++) {
      hash = ((hash << 5) - hash + chunk.charCodeAt(j)) | 0;
    }
  }
  return Math.abs(hash).toString(36);
}

function refreshGame() {
  // 完全重置 iframe:新 key → Vue 销毁旧 iframe → 创建新 iframe
  frameKey.value = Date.now();
  updateAvailable.value = false;
  versionChecked.value = false;
  setTimeout(checkVersion, 2000);
}

function goBack() {
  router.push("/admin/dashboard");
}

onMounted(() => {
  checkVersion();
});
</script>

<style scoped>
.game-player {
  position: fixed;
  inset: 0;
  z-index: 1;
  background: #000;
}

.top-bar {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 44px;
  z-index: 200;
  display: flex;
  align-items: center;
  padding: 0 8px;
  gap: 8px;
  background: linear-gradient(180deg, rgba(0, 0, 0, 0.7), rgba(0, 0, 0, 0));
}

.status-area {
  flex: 1;
  text-align: center;
  font-size: 13px;
  color: rgba(255, 255, 255, 0.8);
}

.update-badge {
  display: inline-block;
  background: #e74c3c;
  color: #fff;
  padding: 4px 12px;
  border-radius: 14px;
  cursor: pointer;
  font-weight: 600;
  animation: pulse 2s infinite;
}
@keyframes pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.7; }
}

.version-ok {
  color: rgba(255, 255, 255, 0.5);
}
.version-checking {
  color: rgba(255, 255, 255, 0.6);
}

.back-btn,
.refresh-btn {
  background: rgba(0, 0, 0, 0.5);
  color: #fff;
  border: none;
  padding: 6px 12px;
  border-radius: 6px;
  font-size: 14px;
  cursor: pointer;
  transition: background 0.2s;
}
.back-btn:hover,
.refresh-btn:hover {
  background: rgba(0, 0, 0, 0.7);
}

.iframe-wrapper {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
}

.game-iframe {
  width: 100%;
  height: 100%;
  border: none;
  display: block;
}
</style>
