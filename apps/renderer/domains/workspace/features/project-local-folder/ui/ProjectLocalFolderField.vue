<!-- apps/renderer/domains/workspace/features/project-local-folder/ui/ProjectLocalFolderField.vue -->
<template>
  <div class="project-local-folder" :class="{ 'project-local-folder--missing': isMissing }">
    <button ref="pickButton" type="button" class="settings-input project-local-folder__pick" :disabled="disabled" @click="choose">
      <FolderIcon class="project-local-folder__icon" />
      <MiddleTruncateText v-if="folder" class="project-local-folder__path" :text="folder.displayPath" />
      <span v-else class="project-local-folder__placeholder">{{ placeholder }}</span>
      <span v-if="isMissing" class="project-local-folder__note">{{ workspaceMessage('workspace.project.modal.localFolderMissing') }}</span>
    </button>
    <IconButton
      v-if="folder"
      class="project-local-folder__clear"
      size="xs"
      :label="workspaceMessage('workspace.project.modal.localFolderClear')"
      :disabled="disabled"
      @click="clear"
    >
      <CloseIcon />
    </IconButton>
  </div>
  <!-- 紧跟在这一行下面：弹窗底部的错误框在矮窗口里要滚动才看得到。 -->
  <div v-if="rejection" class="project-local-folder__rejection">{{ rejection }}</div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { IconButton, MiddleTruncateText } from '@linnya/renderer-ui';
import { CloseIcon, FolderIcon } from '@linnya/renderer-ui/icons';
import type { ProjectLocalFolderView } from '@app/schemas';
import { useWorkspaceLocalization } from '../../../ui/useWorkspaceLocalization';
import { resolveWorkspaceOperationError } from '../../../functions/resolveWorkspaceOperationFailure';
import { chooseProjectLocalFolder } from '../orchestration/chooseProjectLocalFolder';
import { loadProjectLocalFolder } from '../orchestration/loadProjectLocalFolder';

/**
 * 项目弹窗里的“本地文件夹”。只在用户选了或清空后才通知表单：
 * 文件夹暂时找不到时，用户改名称也能照常保存，不会因为没碰过的文件夹被拒绝。
 */
const props = defineProps<{ projectId?: string; disabled?: boolean }>();
const emit = defineEmits<{ (e: 'change', folderPath: string | null): void }>();
const { workspaceMessage } = useWorkspaceLocalization();
const pickButton = ref<HTMLButtonElement | null>(null);

/** undefined：已有项目的登记还没读到。 */
const folder = ref<ProjectLocalFolderView | null | undefined>(props.projectId === undefined ? null : undefined);
/** 刚才选的位置为什么不能用；已登记的文件夹不受影响。 */
const rejection = ref('');
const isMissing = computed(() => folder.value?.available === false);
const placeholder = computed(() => folder.value === null
  ? workspaceMessage('workspace.project.modal.localFolderPlaceholder')
  : '');

if (props.projectId !== undefined) {
  // 不等它再打开弹窗：文件夹在断开的网络磁盘上时，核对可能很慢。
  void loadProjectLocalFolder(props.projectId).then(loaded => {
    if (folder.value === undefined) folder.value = loaded;
  });
}

/** 从打开系统窗口到核对完，这一行不接受别的操作：连点两下会排着队再弹一个窗口，中途清空会被晚到的结果盖回来。 */
let choosing = false;

async function choose() {
  if (choosing) return;
  choosing = true;
  rejection.value = '';
  try {
    const chosen = await chooseProjectLocalFolder(
      workspaceMessage('workspace.project.modal.localFolderPickerTitle'),
      folder.value?.path,
    );
    if (!chosen) return;
    folder.value = chosen;
    emit('change', chosen.path);
  } catch (error) {
    console.error('[ProjectLocalFolderField] 选择本地文件夹失败:', error);
    rejection.value = resolveWorkspaceOperationError(error, workspaceMessage, 'workspace.project.operation.localFolderUnreadable');
  } finally {
    choosing = false;
  }
}

function clear() {
  if (choosing) return;
  folder.value = null;
  rejection.value = '';
  emit('change', null);
  // 清除按钮随之消失，把焦点留在这一行，键盘用户不会被带回弹窗开头。
  pickButton.value?.focus();
}
</script>
