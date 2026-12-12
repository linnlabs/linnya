<template>
  <node-view-wrapper class="latex-block-view" ref="nodeViewWrapperRef" :data-node-id="props.node.attrs.id">
    <div v-if="revision.badge.value" class="latex-revision" contenteditable="false" role="status">
      <span>{{ editorMessage(revision.badge.value === 'deleted' ? 'editor.latexBlock.revision.deletedBadge' : 'editor.latexBlock.revision.proposedBadge') }}</span>
      <BaseButton v-if="revision.canToggleBaseline.value" variant="plain" size="sm" @click.stop="revision.toggleBaseline">
        {{ editorMessage(revision.showingBaseline.value ? 'editor.latexBlock.revision.showProposed' : 'editor.latexBlock.revision.showBaseline') }}
      </BaseButton>
    </div>
    <LatexBlockPreview :source="displayedSource" @activate="openLatexPanel" />
  </node-view-wrapper>
</template>

<script setup>
import { computed, ref, watch, inject } from 'vue';
import { NodeViewWrapper, nodeViewProps } from '@tiptap/vue-3';
import LatexBlockPreview from './LatexBlockPreview.vue';
import { useLatexEditorStore } from '../store/latexEditor';
import { useLatexEditorActions } from '../runtime';
import { useCurrentBlockActivation } from '../../../ui/composables/useCurrentBlockActivation';
import { EDITOR_KEY } from '../../../core/tokens';
import { useEditorLocalization } from '../../../ui/useEditorLocalization';
import { BaseButton } from '@linnya/renderer-ui';
import { useLatexRevisionView } from '../orchestration/useLatexRevisionView';

const props = defineProps(nodeViewProps);
const latexStore = useLatexEditorStore();
const latexActions = useLatexEditorActions();
const injectedEditor = inject(EDITOR_KEY, null);
const { editorMessage } = useEditorLocalization();

// 块激活状态：当前块内无 hover 控件需要门控，
// 但接入后 LatexInputPanel 的保活机制可以通过此上下文协调
const blockActivation = useCurrentBlockActivation();

// --- Refs ---
const nodeViewWrapperRef = ref(null);
const rootBlockId = computed(() => {
  void props.node;
  const pos = props.getPos();
  if (typeof pos !== 'number') return null;
  const id = props.editor.state.doc.resolve(pos).parent.attrs.id;
  return typeof id === 'string' ? id : null;
});
const revision = useLatexRevisionView(props.editor, rootBlockId);
const displayedSource = computed(() => {
  if (revision.displaysBaseline.value) return revision.baselineSource.value;
  if (!revision.pending.value && latexStore.isPanelVisible && latexStore.targetNodeId === props.node.attrs.id) {
    return latexStore.currentSource;
  }
  return props.node.attrs.latexSource;
});

watch(revision.pending, pending => {
  if (pending && latexStore.isPanelVisible && latexStore.targetNodeId === props.node.attrs.id) void latexActions.hidePanel();
});

const openLatexPanel = () => {
  if (!props.editor.isEditable || revision.pending.value) return;
  if (latexStore.isPanelVisible && latexStore.targetNodeId === props.node.attrs.id) {
    latexActions.submitCurrentLatex();
    return;
  }

  let editorToUse = props.editor || (injectedEditor && typeof injectedEditor.value !== 'undefined' ? injectedEditor.value : injectedEditor) || null;

  if (!editorToUse) {
      console.error('[LatexBlockView] 无法获取编辑器实例');
  }

  const domElement = nodeViewWrapperRef.value?.$el || nodeViewWrapperRef.value;
  let referenceElementForPanel = null;

  if (domElement instanceof Element) {
      referenceElementForPanel = domElement;
  } else {
      console.warn('[LatexBlockView] Cannot find DOM element reliably, attempting fallback querySelector');
      referenceElementForPanel = document.querySelector(`.latex-block-view[data-node-id="${props.node.attrs.id}"]`);
  }

  latexStore.showPanel(
    props.node.attrs.id,
    props.node.attrs.latexSource,
    referenceElementForPanel,
    editorToUse
  );
};

</script>
