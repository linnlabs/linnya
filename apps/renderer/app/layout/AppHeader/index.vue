<template>
  <header class="app-header">
    <!-- 侧边栏扩展区域 - 当sidebar展开时显示 -->
    <transition :name="sidebarTransitionName">
      <div
        v-show="uiStore.sidebarVisible"
        class="sidebar-extension"
        :style="{ width: `${uiStore.sidebarWidth}px` }"
      />
    </transition>

    <!-- 左侧区域：功能按钮 + 标题（左对齐） -->
    <HeaderLeftSection
      :is-mac="isMac"
      :is-window-maximized="isWindowMaximized"
      :recording-control="recordingControl"
      @update-entry-width-change="updateEntryWidth = $event"
    />

    <!-- 右侧按钮区域 -->
    <HeaderRightSection
      :is-mac="isMac"
      :is-window-maximized="isWindowMaximized"
      :update-entry-width="updateEntryWidth"
      :has-recording-control="!!recordingControl"
    />
  </header>
</template>

<script setup lang="ts">
import { ref, onMounted, onUnmounted, watchEffect } from 'vue';
import { useUIStore } from '@/shared/stores/ui';
import { computeHeaderSidebarMinWidth } from '@/app/layout/functions/headerPaneGeometry';
import HeaderLeftSection from './HeaderLeftSection.vue';
import HeaderRightSection from './HeaderRightSection.vue';

const uiStore = useUIStore();
const recordingControl = import.meta.env.DEV ? window.electronAPI?.developmentRecording : undefined;

// 检测操作系统
const isMac = ref(false);
// 窗口最大化状态
const isWindowMaximized = ref(false);
// 左侧更新入口的实际宽度：侧栏收起时主区域标题要让开它。
const updateEntryWidth = ref(0);
let cleanupListener: (() => void) | null = null;

// 侧栏最窄时也要放下收成图标的更新入口；窗口按钮占位随全屏变化，下限跟着窗口状态走。
watchEffect(() => {
  uiStore.setSidebarMinWidth(computeHeaderSidebarMinWidth({
    hasRecordingControl: !!recordingControl,
    isMac: isMac.value,
    isWindowMaximized: isWindowMaximized.value,
  }));
});

onMounted(() => {
  // 检测是否为 macOS
  isMac.value =
    /Mac|iPod|iPhone|iPad/.test(navigator.platform) || navigator.platform === 'MacIntel';

  // 监听窗口最大化状态（仅在 Electron 环境下可用）
  const electronApi = window.electronAPI;
  if (electronApi && typeof electronApi.onWindowMaximizedState === 'function') {
    cleanupListener = electronApi.onWindowMaximizedState((isMaximized: boolean) => {
      isWindowMaximized.value = isMaximized;
    });
  }
});

onUnmounted(() => {
  if (cleanupListener) {
    cleanupListener();
  }
});

// 计算侧边栏过渡名称，与 AppLayout 保持一致。
// 中文说明：Header 上的侧边栏背景必须和真实 Sidebar 同步滑出；
// 如果这里使用 width 收缩，会在关闭瞬间留下一个很窄的背景条。
const sidebarTransitionName = 'sidebar-fade';
</script>
