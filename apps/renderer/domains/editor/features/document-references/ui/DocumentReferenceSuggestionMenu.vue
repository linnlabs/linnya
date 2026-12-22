<template>
  <SuggestionPopup class="editor-suggestion-popup" :client-rect="clientRect" @dismiss="emit('dismiss')">
    <CustomSelect
      v-if="items.length > 0"
      ref="customSelectRef"
      class="document-reference-menu"
      :model-value="null"
      :options="options"
      :manual-mode="true"
      :auto-focus-option="false"
      :enable-keyboard-nav="true"
      option-label-overflow="middle-ellipsis"
      :min-width="hasSectionRows ? '320px' : '240px'"
      :on-select="handleSelect"
    />
    <div v-else class="editor-suggestion-popup__empty">
      {{ editorMessage('editor.documentReference.suggestion.empty') }}
    </div>
  </SuggestionPopup>
</template>

<script setup lang="ts">
import { computed, ref, type Component } from 'vue';
import {
  CustomSelect,
  type CustomSelectKeyboardNavigationInput,
  type CustomSelectOption,
} from '@linnya/renderer-ui';
import { HeadingIcon } from '@linnya/renderer-ui/icons';
import { SuggestionPopup } from '@/shared/suggestion-popup';
import { useEditorLocalization } from '../../../ui/useEditorLocalization';
import type { DocumentReferenceSuggestion } from '../definitions/documentReferenceUi';
import {
  formatSectionSuggestionLabel,
  readDocumentReferenceCandidateFolder,
} from '../functions/documentReferenceCandidatePresentation';

/**
 * @ 文档引用候选菜单：与斜杠菜单同一个定位外壳（SuggestionPopup）和共享菜单组件（CustomSelect），
 * 宽度、行高、高亮、键盘导航、滚动与进场动效都一致。文档行是文档名，所在文件夹放在右侧淡色显示；根目录文档只显示名字。
 * 小节行紧跟在所属文档下面，写成“文档 › 上级小节 › 小节”。名称放不下时截中间，保留结尾的版本号或最后一级小节。
 */
const props = defineProps<{
  readonly items: readonly DocumentReferenceSuggestion[];
  readonly command: (item: DocumentReferenceSuggestion) => void;
  readonly readIcon: (nodeType: string) => Component;
  readonly clientRect?: (() => DOMRect | null) | null;
}>();
const emit = defineEmits<{ dismiss: [] }>();
const { editorMessage } = useEditorLocalization();

/** 共享菜单对外暴露的键盘入口；编辑器持有焦点，按键由 Suggestion 转交过来。 */
const customSelectRef = ref<{ onKeyDown(input: CustomSelectKeyboardNavigationInput): boolean } | null>(null);

const itemValue = (item: DocumentReferenceSuggestion) =>
  item.kind === 'document' ? item.candidate.documentId : `${item.candidate.documentId}#${item.section.blockId}`;

// 有小节行时放宽到共享菜单的最大宽度（320px），常见长度的文档名下“文档 › 上级 › 小节”能整行显示。
const hasSectionRows = computed(() => props.items.some(item => item.kind === 'section'));
const options = computed<CustomSelectOption<string>[]>(() => props.items.map(item => {
  if (item.kind === 'section')
    return {
      value: itemValue(item),
      text: formatSectionSuggestionLabel(item.candidate.title, item.section.path),
      iconComponent: HeadingIcon,
    };
  const folder = readDocumentReferenceCandidateFolder(item.candidate.path);
  return {
    value: itemValue(item),
    text: item.candidate.title,
    iconComponent: props.readIcon(item.candidate.nodeType),
    ...(folder ? { shortcut: folder, shortcutClassName: 'document-reference-menu__folder' } : {}),
  };
}));

function handleSelect(value: string | null): void {
  const item = props.items.find(candidate => itemValue(candidate) === value);
  if (item) props.command(item);
}

/** 上下键与回车交给共享菜单；返回是否已处理。 */
function onKeyDown(input: CustomSelectKeyboardNavigationInput): boolean {
  return customSelectRef.value?.onKeyDown(input) ?? false;
}

defineExpose({ onKeyDown });
</script>
