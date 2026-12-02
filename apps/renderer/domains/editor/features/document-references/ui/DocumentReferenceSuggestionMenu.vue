<template>
  <SuggestionPopup v-slot="{ motionDirection }" :client-rect="clientRect">
    <CustomSelect
      ref="customSelectRef"
      class="document-reference-menu"
      :model-value="null"
      :options="options"
      :manual-mode="true"
      :auto-focus-option="false"
      :enable-keyboard-nav="true"
      :options-motion-direction="motionDirection"
      option-label-overflow="ellipsis"
      min-width="240px"
      :on-select="handleSelect"
    />
  </SuggestionPopup>
</template>

<script setup lang="ts">
import { computed, ref, type Component } from 'vue';
import {
  CustomSelect,
  type CustomSelectKeyboardNavigationInput,
  type CustomSelectOption,
} from '@linnya/renderer-ui';
import type { DocumentReferenceCandidate } from '@app/schemas';
import { SuggestionPopup } from '@/domains/editor/shared/suggestion-popup';
import { readDocumentReferenceCandidateFolder } from '../functions/documentReferenceCandidatePresentation';

/**
 * @ 文档引用候选菜单：与斜杠菜单同一个定位外壳（SuggestionPopup）和共享菜单组件（CustomSelect），
 * 宽度、行高、高亮、键盘导航、滚动与进场动效都一致。每行是文档名，所在文件夹放在右侧淡色显示；根目录文档只显示名字。
 */
const props = defineProps<{
  readonly items: readonly DocumentReferenceCandidate[];
  readonly command: (candidate: DocumentReferenceCandidate) => void;
  readonly readIcon: (nodeType: string) => Component;
  readonly clientRect?: (() => DOMRect | null) | null;
}>();

/** 共享菜单对外暴露的键盘入口；编辑器持有焦点，按键由 Suggestion 转交过来。 */
const customSelectRef = ref<{ onKeyDown(input: CustomSelectKeyboardNavigationInput): boolean } | null>(null);

const options = computed<CustomSelectOption<string>[]>(() => props.items.map(candidate => {
  const folder = readDocumentReferenceCandidateFolder(candidate.path);
  return {
    value: candidate.documentId,
    text: candidate.title,
    iconComponent: props.readIcon(candidate.nodeType),
    ...(folder ? { shortcut: folder, shortcutClassName: 'document-reference-menu__folder' } : {}),
  };
}));

function handleSelect(documentId: string | null): void {
  const candidate = props.items.find(item => item.documentId === documentId);
  if (candidate) props.command(candidate);
}

/** 上下键与回车交给共享菜单；返回是否已处理。 */
function onKeyDown(input: CustomSelectKeyboardNavigationInput): boolean {
  return customSelectRef.value?.onKeyDown(input) ?? false;
}

defineExpose({ onKeyDown });
</script>
