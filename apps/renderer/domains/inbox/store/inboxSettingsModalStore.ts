import { defineStore } from 'pinia';
import { ref } from 'vue';

export interface OpenInboxSettingsModalParams {
  /** 指定项目时直接编辑该项目设置；为空时由弹窗让用户选择项目。 */
  readonly projectId?: string | null;
}

/**
 * 项目来件设置弹窗的开关与初始目标项目状态。
 * 来件列表与详情已并入总览「等你处理」，此处只保留按项目的来件静音与默认对话设置入口。
 */
export const useInboxSettingsModalStore = defineStore('inbox-settings-modal', () => {
  const visible = ref(false);
  const projectId = ref<string | null>(null);
  const openSeq = ref(0);

  function open(params: OpenInboxSettingsModalParams = {}): void {
    const normalizedProjectId = params.projectId?.trim() || null;
    projectId.value = normalizedProjectId;
    openSeq.value += 1;
    visible.value = true;
  }

  function close(): void {
    visible.value = false;
    projectId.value = null;
  }

  return {
    visible,
    projectId,
    openSeq,
    open,
    close,
  };
});
