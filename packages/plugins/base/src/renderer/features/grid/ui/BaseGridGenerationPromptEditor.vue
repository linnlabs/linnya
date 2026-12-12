<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import {
  defaultGenerationTranslate,
  formatGenerationMessage,
  type GenerationMessageKey,
} from '../definitions/generationMessages';
import type { GridTranslateFn } from '../definitions/gridMessages';
import type { BaseGridColumn } from '../definitions/gridTypes';
import {
  appendColumnSegment,
  normalizePromptSegments,
  type GenerationPromptSegment,
} from '../functions/gridGenerationPrompt';

const props = withDefaults(
  defineProps<{
    segments: readonly GenerationPromptSegment[];
    columns: readonly BaseGridColumn[];
    placeholder?: string;
    disabled?: boolean;
    ariaLabel?: string;
    translate?: GridTranslateFn;
  }>(),
  {
    placeholder: '',
    disabled: false,
    ariaLabel: '',
    translate: defaultGenerationTranslate,
  }
);

const emit = defineEmits<{
  'update:segments': [segments: readonly GenerationPromptSegment[]];
}>();

const editorRef = ref<HTMLDivElement | null>(null);

const columnLabelById = computed(() => {
  const map = new Map<string, string>();
  for (const col of props.columns) {
    map.set(col.id, col.label);
  }
  return map;
});

function tGen(
  key: GenerationMessageKey,
  params?: Readonly<Record<string, string | number>>
): string {
  return formatGenerationMessage(props.translate, key, params);
}

function labelForColumn(columnId: string): string {
  return columnLabelById.value.get(columnId) ?? tGen('base.grid.generation.promptUnknownColumn');
}

function segmentsKey(segments: readonly GenerationPromptSegment[]): string {
  return JSON.stringify(
    segments.map(seg =>
      seg.kind === 'column'
        ? ['c', seg.columnId, labelForColumn(seg.columnId)]
        : ['t', seg.text]
    )
  );
}

/**
 * 构造内联不可编辑的列名引用块 DOM，底层通过 `data-prompt-ref-col` 保存稳定列 ID，
 * 用户只看到列名而无需记忆 `{{1}}` 编号。
 */
function createChipElement(columnId: string): HTMLSpanElement {
  const label = labelForColumn(columnId);
  const chip = document.createElement('span');
  chip.className = 'base-grid-gen__prompt-chip';
  chip.contentEditable = 'false';
  chip.dataset.promptRefCol = columnId;

  const text = document.createElement('span');
  text.className = 'base-grid-gen__prompt-chip-label';
  text.textContent = label;
  chip.appendChild(text);

  if (!props.disabled) {
    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'base-grid-gen__prompt-chip-remove';
    removeBtn.dataset.promptRefRemove = columnId;
    removeBtn.tabIndex = -1;
    removeBtn.setAttribute(
      'aria-label',
      tGen('base.grid.generation.promptRemoveRefAria', { column: label })
    );
    removeBtn.textContent = '×';
    chip.appendChild(removeBtn);
  }

  return chip;
}

function readSegmentsFromNode(node: Node, out: GenerationPromptSegment[]): void {
  if (node.nodeType === Node.TEXT_NODE) {
    const text = node.textContent ?? '';
    if (text) out.push({ kind: 'text', text });
    return;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return;
  const el = node as HTMLElement;
  const refCol = el.dataset.promptRefCol;
  if (refCol) {
    out.push({ kind: 'column', columnId: refCol });
    return;
  }
  if (el.tagName === 'BR') {
    out.push({ kind: 'text', text: '\n' });
    return;
  }
  const isBlock = el.tagName === 'DIV' || el.tagName === 'P';
  if (isBlock && out.length > 0) {
    const prev = out[out.length - 1];
    if (!(prev.kind === 'text' && prev.text.endsWith('\n'))) {
      out.push({ kind: 'text', text: '\n' });
    }
  }
  for (const child of Array.from(el.childNodes)) {
    readSegmentsFromNode(child, out);
  }
}

function readSegmentsFromDom(): readonly GenerationPromptSegment[] {
  const root = editorRef.value;
  if (!root) return [];
  const raw: GenerationPromptSegment[] = [];
  for (const child of Array.from(root.childNodes)) {
    readSegmentsFromNode(child, raw);
  }
  return normalizePromptSegments(raw);
}

function renderSegmentsToDom(segments: readonly GenerationPromptSegment[]): void {
  const root = editorRef.value;
  if (!root) return;
  const currentDomKey = segmentsKey(readSegmentsFromDom());
  if (currentDomKey === segmentsKey(segments)) return;

  root.replaceChildren();
  for (const seg of segments) {
    if (seg.kind === 'column') {
      root.appendChild(createChipElement(seg.columnId));
    } else {
      root.appendChild(document.createTextNode(seg.text));
    }
  }
}

function emitDomSegments(): void {
  emit('update:segments', readSegmentsFromDom());
}

function handleInput(): void {
  if (props.disabled) return;
  emitDomSegments();
}

function handleClick(event: MouseEvent): void {
  if (props.disabled) return;
  const target = event.target instanceof Element ? event.target : null;
  const removeBtn = target?.closest<HTMLElement>('[data-prompt-ref-remove]');
  if (!removeBtn) return;
  event.preventDefault();
  event.stopPropagation();
  const chip = removeBtn.closest<HTMLElement>('[data-prompt-ref-col]');
  if (chip && editorRef.value?.contains(chip)) {
    chip.remove();
    emitDomSegments();
    editorRef.value.focus();
  }
}

function handlePaste(event: ClipboardEvent): void {
  if (props.disabled) return;
  const text = event.clipboardData?.getData('text/plain');
  if (text === undefined) return;
  event.preventDefault();
  const root = editorRef.value;
  if (!root) return;
  const sel = typeof window !== 'undefined' ? window.getSelection() : null;
  if (sel && sel.rangeCount > 0 && root.contains(sel.anchorNode)) {
    const range = sel.getRangeAt(0);
    range.deleteContents();
    const textNode = document.createTextNode(text);
    range.insertNode(textNode);
    range.setStartAfter(textNode);
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);
  } else {
    root.appendChild(document.createTextNode(text));
  }
  emitDomSegments();
}

/**
 * 在当前光标处插入列名引用块；若输入框未聚焦则追加到末尾并保持空格分隔。
 */
function insertColumnRef(columnId: string): void {
  if (props.disabled || !columnId) return;
  const root = editorRef.value;
  const sel = typeof window !== 'undefined' ? window.getSelection() : null;
  if (root && sel && sel.rangeCount > 0 && root.contains(sel.anchorNode)) {
    const range = sel.getRangeAt(0);
    range.deleteContents();
    const chip = createChipElement(columnId);
    const trailingSpace = document.createTextNode(' ');
    range.insertNode(trailingSpace);
    range.insertNode(chip);
    range.setStartAfter(trailingSpace);
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);
    emitDomSegments();
    root.focus();
    return;
  }

  const next = appendColumnSegment(props.segments, columnId);
  renderSegmentsToDom(next);
  emit('update:segments', next);
  root?.focus();
}

const isEmpty = computed(() => props.segments.length === 0);

watch(
  () => [segmentsKey(props.segments), props.disabled],
  () => {
    renderSegmentsToDom(props.segments);
  }
);

onMounted(() => {
  renderSegmentsToDom(props.segments);
});

defineExpose({ insertColumnRef });
</script>

<template>
  <div
    ref="editorRef"
    class="base-grid-gen__prompt-editor"
    :class="{
      'base-grid-gen__prompt-editor--empty': isEmpty,
      'base-grid-gen__prompt-editor--disabled': disabled,
    }"
    :contenteditable="disabled ? 'false' : 'true'"
    role="textbox"
    aria-multiline="true"
    :aria-label="ariaLabel"
    :aria-disabled="disabled ? 'true' : undefined"
    :data-placeholder="placeholder"
    data-generation-prompt-input="true"
    @input="handleInput"
    @click="handleClick"
    @paste="handlePaste"
  />
</template>
