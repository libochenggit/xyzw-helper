<template>
  <header class="page-header-bar">
    <div class="page-header-text">
      <h1 class="page-header-title hide-on-narrow">{{ title }}</h1>
      <p v-if="description || $slots.description" class="page-header-desc">
        <slot name="description">{{ description }}</slot>
      </p>
    </div>
    <div v-if="$slots.default" class="page-header-actions">
      <slot />
    </div>
  </header>
</template>

<script setup>
/**
 * 统一的页面标题栏：左侧标题 + 一行说明，右侧操作按钮（窄屏自动换到下一行）。
 */
defineProps({
  title: { type: String, required: true },
  description: { type: String, default: "" },
});
</script>

<style scoped lang="scss">
.page-header-bar {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px 16px;
  margin-bottom: 16px;
}

.page-header-text {
  min-width: 0;
}

.page-header-title {
  margin: 0;
  font-size: 22px;
  font-weight: 600;
  line-height: 1.3;
  color: var(--text-primary);
  word-break: keep-all;
}

.page-header-desc {
  margin: 4px 0 0;
  font-size: 13px;
  color: var(--text-tertiary);
  overflow-wrap: anywhere;
}

.page-header-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

/* 窄屏时外壳顶栏已显示页面名称，这里不再重复标题 */
@media (max-width: 1023px) {
  .page-header-title.hide-on-narrow {
    display: none;
  }

  .page-header-desc {
    margin-top: 0;
  }
}

@media (max-width: 640px) {
  .page-header-bar {
    margin-bottom: 12px;
  }

  .page-header-title {
    font-size: 19px;
  }

  .page-header-actions {
    width: 100%;
  }
}
</style>
