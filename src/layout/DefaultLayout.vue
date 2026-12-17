<template>
  <div class="app-shell">
    <!-- 电脑：左侧固定侧边栏 -->
    <aside class="sidebar">
      <router-link to="/admin/dashboard" class="brand">
        <img src="/icons/xiaoyugan.png" alt="XYZW" class="brand-logo" />
        <span class="brand-text">XYZW 控制台</span>
      </router-link>
      <nav class="nav">
        <template v-for="group in visibleGroups" :key="group.title">
          <div class="nav-group-title">{{ group.title }}</div>
          <router-link
            v-for="item in group.items"
            :key="item.to"
            :to="item.to"
            class="nav-item"
            active-class="active"
          >
            <n-icon :component="item.icon" class="nav-icon" />
            <span>{{ item.label }}</span>
          </router-link>
        </template>
      </nav>
      <div class="sidebar-footer">
        <n-dropdown
          trigger="click"
          placement="top-start"
          :options="accountOptions"
          @select="handleAccountSelect"
        >
          <button class="account-switch" type="button">
            <n-avatar
              round
              size="small"
              :src="selectedToken?.avatar || '/icons/xiaoyugan.png'"
              fallback-src="/icons/xiaoyugan.png"
            />
            <span class="account-text">
              <span class="account-label">当前账号</span>
              <span class="account-name">{{
                selectedToken?.name || "未选择"
              }}</span>
            </span>
            <n-icon :component="ChevronUp" class="account-caret" />
          </button>
        </n-dropdown>
        <ThemeToggle />
      </div>
    </aside>

    <!-- 手机：顶栏 + 抽屉 -->
    <header class="topbar">
      <button
        class="icon-btn"
        type="button"
        aria-label="打开菜单"
        @click="isDrawerOpen = true"
      >
        <n-icon :component="Menu" />
      </button>
      <div class="topbar-title">{{ currentTitle }}</div>
      <ThemeToggle />
      <n-dropdown
        trigger="click"
        placement="bottom-end"
        :options="accountOptions"
        @select="handleAccountSelect"
      >
        <button class="icon-btn" type="button" aria-label="切换账号">
          <n-avatar
            round
            size="small"
            :src="selectedToken?.avatar || '/icons/xiaoyugan.png'"
            fallback-src="/icons/xiaoyugan.png"
          />
        </button>
      </n-dropdown>
    </header>

    <n-drawer v-model:show="isDrawerOpen" placement="left" :width="248">
      <div class="drawer">
        <router-link
          to="/admin/dashboard"
          class="brand"
          @click="isDrawerOpen = false"
        >
          <img src="/icons/xiaoyugan.png" alt="XYZW" class="brand-logo" />
          <span class="brand-text">XYZW 控制台</span>
        </router-link>
        <nav class="nav">
          <template v-for="group in visibleGroups" :key="group.title">
            <div class="nav-group-title">{{ group.title }}</div>
            <router-link
              v-for="item in group.items"
              :key="item.to"
              :to="item.to"
              class="nav-item"
              active-class="active"
              @click="isDrawerOpen = false"
            >
              <n-icon :component="item.icon" class="nav-icon" />
              <span>{{ item.label }}</span>
            </router-link>
          </template>
        </nav>
      </div>
    </n-drawer>

    <main class="app-main">
      <div class="app-content">
        <router-view />
      </div>
    </main>
  </div>
</template>

<script setup>
import { ChevronUp, Menu } from "@vicons/ionicons5";
import { useDialog, useMessage } from "naive-ui";
import { computed, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import ThemeToggle from "@/components/Common/ThemeToggle.vue";
import { findNavLabel, navGroups } from "@/layout/navItems";
import { selectedToken, useTokenStore } from "@/stores/tokenStore";

const tokenStore = useTokenStore();
const router = useRouter();
const route = useRoute();
const message = useMessage();
const dialog = useDialog();

const isDrawerOpen = ref(false);

const visibleGroups = computed(() =>
  navGroups
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => !item.visible || item.visible()),
    }))
    .filter((group) => group.items.length > 0),
);

const currentTitle = computed(
  () => findNavLabel(route.path) || route.meta?.title || "XYZW 控制台",
);

const accountOptions = computed(() => {
  const accounts = tokenStore.gameTokens.map((token) => ({
    label:
      token.id === selectedToken.value?.id ? `✓ ${token.name}` : token.name,
    key: `account:${token.id}`,
  }));
  return [
    ...(accounts.length
      ? [
          {
            type: "group",
            label: "切换账号",
            key: "accounts",
            children: accounts,
          },
        ]
      : []),
    { type: "divider", key: "d1" },
    { label: "Token管理", key: "manage" },
    { label: "清除所有Token并退出", key: "logout" },
  ];
});

const handleAccountSelect = (key) => {
  if (key.startsWith("account:")) {
    const id = key.slice("account:".length);
    if (id !== selectedToken.value?.id) {
      tokenStore.selectToken(id);
      message.success("已切换账号");
    }
    return;
  }
  if (key === "manage") {
    router.push("/tokens");
    return;
  }
  if (key === "logout") {
    dialog.warning({
      title: "清除所有Token",
      content: "会删除本浏览器里保存的全部账号和登录凭证，确定吗？",
      positiveText: "清除",
      negativeText: "取消",
      onPositiveClick: async () => {
        await tokenStore.clearAllTokens();
        message.success("已清除所有Token");
        router.push("/tokens");
      },
    });
  }
};
</script>

<style scoped lang="scss">
$sidebar-width: 220px;
$topbar-height: 52px;

.app-shell {
  min-height: 100vh;
}

// ---------- 侧边栏（电脑） ----------
.sidebar {
  position: fixed;
  inset: 0 auto 0 0;
  width: $sidebar-width;
  display: flex;
  flex-direction: column;
  background: var(--bg-primary);
  border-right: 1px solid var(--border-light);
  z-index: var(--z-sticky);
}

.brand {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 60px;
  padding: 0 18px;
  flex-shrink: 0;
  color: var(--text-primary);
  text-decoration: none;

  &:hover {
    color: var(--text-primary);
  }
}

.brand-logo {
  width: 30px;
  height: 30px;
}

.brand-text {
  font-size: 16px;
  font-weight: var(--font-weight-semibold);
  white-space: nowrap;
}

.nav {
  flex: 1;
  overflow-y: auto;
  padding: 4px 10px 12px;
}

.nav-group-title {
  padding: 14px 10px 6px;
  font-size: 12px;
  color: var(--text-tertiary);
}

.nav-item {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 38px;
  padding: 0 10px;
  margin-bottom: 2px;
  border-radius: 6px;
  color: var(--text-secondary);
  font-size: 14px;
  text-decoration: none;
  white-space: nowrap;
  transition:
    background var(--transition-fast),
    color var(--transition-fast);

  &:hover {
    background: var(--bg-tertiary);
    color: var(--text-primary);
  }

  &.active {
    background: var(--primary-color-light);
    color: var(--primary-color);
    font-weight: var(--font-weight-medium);
  }
}

.nav-icon {
  font-size: 18px;
  flex-shrink: 0;
}

.sidebar-footer {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px;
  border-top: 1px solid var(--border-light);
}

.account-switch {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
  border-radius: 6px;
  text-align: left;
  color: var(--text-primary);

  &:hover {
    background: var(--bg-tertiary);
  }
}

.account-text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  line-height: 1.3;
}

.account-label {
  font-size: 11px;
  color: var(--text-tertiary);
}

.account-name {
  font-size: 13px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.account-caret {
  color: var(--text-tertiary);
  flex-shrink: 0;
}

// ---------- 顶栏（手机） ----------
.topbar {
  display: none;
  position: sticky;
  top: 0;
  z-index: var(--z-sticky);
  height: $topbar-height;
  align-items: center;
  gap: 6px;
  padding: 0 8px;
  background: var(--bg-primary);
  border-bottom: 1px solid var(--border-light);
}

.topbar-title {
  flex: 1;
  min-width: 0;
  font-size: 16px;
  font-weight: var(--font-weight-semibold);
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 40px;
  border-radius: 6px;
  font-size: 22px;
  color: var(--text-primary);

  &:hover {
    background: var(--bg-tertiary);
  }
}

.drawer {
  display: flex;
  flex-direction: column;
  height: 100%;
  background: var(--bg-primary);
}

// ---------- 内容区 ----------
.app-main {
  margin-left: $sidebar-width;
  min-height: 100vh;
}

.app-content {
  max-width: 1440px;
  margin: 0 auto;
  padding: 24px;
}

@media (max-width: 1023px) {
  .sidebar {
    display: none;
  }

  .topbar {
    display: flex;
  }

  .app-main {
    margin-left: 0;
    min-height: calc(100vh - #{$topbar-height});
  }

  .app-content {
    padding: 12px;
  }
}
</style>
