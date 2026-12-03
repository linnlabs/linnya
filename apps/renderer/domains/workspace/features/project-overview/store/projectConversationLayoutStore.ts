import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import { getRendererPersistStorage } from '@/shared/persistence/rendererPersistStorage';
import type { ProjectConversationColumnId, ProjectConversationColumnWidths } from '../definitions/projectConversations';
import {
  DEFAULT_PROJECT_CONVERSATION_COLUMN_WIDTHS,
  normalizeProjectConversationColumnWidths,
  resizeProjectConversationColumn,
} from '../functions/projectConversationLayout';

/**
 * 对话页表格的列宽。所有项目共用，保存在本机界面偏好里（与文件页列配置分开存，两张表的列不同）。
 */
export const useProjectConversationLayoutStore = defineStore('workspace-project-conversation-layout', () => {
  // Pinia hydrate 会合并普通对象，不能把冻结的默认常量放进可写 state；null 表示尚未保存偏好。
  const savedWidths = ref<unknown>(null);
  const widths = computed<ProjectConversationColumnWidths>(() => normalizeProjectConversationColumnWidths(savedWidths.value));

  function resizeColumn(id: ProjectConversationColumnId, width: number): void {
    savedWidths.value = resizeProjectConversationColumn(widths.value, id, width);
  }

  function resetColumn(id: ProjectConversationColumnId): void {
    resizeColumn(id, DEFAULT_PROJECT_CONVERSATION_COLUMN_WIDTHS[id]);
  }

  return { savedWidths, widths, resizeColumn, resetColumn };
}, {
  persist: {
    key: 'project-conversation-layout',
    storage: getRendererPersistStorage(),
    pick: ['savedWidths'],
  },
});
