<!--
 * AnnotationItem.vue
 * 一条批注按状态显示为：新建输入框、编辑输入框或查看内容。
 *
 * 中文说明：正文右侧的批注列和窄窗格里的段落卡片都用它展示每一条批注，
 * 操作统一走 useAnnotationPanelActions；两处的差别只在外层怎么摆放。
 * 列需要在高度变化时重新避让重叠，所以把“这条的高度可能变了”通过 layout-change 交给外层。
-->
<template>
  <NewAnnotation
    v-if="panel.state === AnnotationState.CREATING"
    :panel="panel"
    :block-id="panel.blockId"
    @cancel="actions.cancelCreating"
    @save="actions.confirmCreating"
    @height-change="emit('layout-change', panel.id)"
    @ai-action="actions.runAi(panel.id)"
  />
  <AnnotationEditor
    v-else-if="panel.state === AnnotationState.EDITING"
    :panel="panel"
    @cancel="actions.cancelEditing"
    @save="actions.saveEdit"
    @draft-change="actions.updateEditDraft"
    @height-changed="emit('layout-change', panel.id)"
    @ai-action="actions.runAi(panel.id)"
  />
  <AnnotationDisplay
    v-else
    :panel="panel"
    @edit="startEditing"
    @resolve="actions.resolve(panel.id)"
    @reopen="actions.reopen(panel.id)"
    @delete="actions.deleteAnnotation(panel.id, panel.blockId)"
    @ai-action="actions.runAi(panel.id)"
  />
</template>

<script setup>
import { nextTick } from 'vue';
import { AnnotationState } from '../commands/AnnoStateCommands';
import AnnotationDisplay from './AnnotationDisplay.vue';
import AnnotationEditor from './AnnotationEditor.vue';
import NewAnnotation from './NewAnnotation.vue';

const props = defineProps({
  panel: { type: Object, required: true },
  /** useAnnotationPanelActions() 的返回值，由外层创建一次后传入。 */
  actions: { type: Object, required: true },
});

const emit = defineEmits(['layout-change']);

function startEditing() {
  props.actions.startEditing(props.panel.id);
  // 编辑框挂上后高度可能和查看时不同，交给外层重新避让。
  nextTick(() => emit('layout-change', props.panel.id));
}
</script>
