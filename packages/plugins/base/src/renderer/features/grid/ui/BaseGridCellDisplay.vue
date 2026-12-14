<script setup lang="ts">
import type { JsonValue } from '@app/schemas';
import type { BaseCellPresentation, BaseRelationItem } from '@plugin/base/shared';
import { CustomCheckbox, ImagePreviewModal, TagChip, useTimer } from '@linnya/renderer-ui';
import {
  AddIcon,
  CheckmarkIcon,
  ClockIcon,
  CopyIcon,
  DocumentPersonIcon,
  EllipseIcon,
  ExternalLinkIcon,
  ImageIcon,
  LinkIcon,
  ProgressCircleIcon,
  SubtractCircleIcon,
} from '@linnya/renderer-ui/icons';
import { computed, shallowRef } from 'vue';
import StarIcon from '../../../icon/StarIcon.vue';
import {
  isRatingValue,
  ratingMaxOf,
  splitStoredColors,
} from '../../../../shared/features/displayColumns/displayValues';
import type { GridCellEditorRegistration } from '../definitions/cellEditorRegistry';
import { useGridImagePreview } from '../orchestration/useGridImagePreview';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridMessageKey,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { BaseGridColumn } from '../definitions/gridTypes';
import {
  isSafeClickableUrl,
  parseAssetsValue,
  parseRelationValue,
  resolveOptionColorTokens,
} from '../functions/cellValueParsing';
import { showsPercentBar } from '../functions/cellDisplayMode';
import { resolveColumnChoiceDisplay } from '../functions/gridColumnMenu';
import { FileLinksCell } from '../../fileLinks';

const props = withDefaults(
  defineProps<{
    column: BaseGridColumn;
    registration: GridCellEditorRegistration;
    value: JsonValue | undefined;
    presentation?: BaseCellPresentation;
    readonly?: boolean;
    canChooseImage?: boolean;
    /** 为 true 时（如记录详情）多选与关系标签完整折行展示，不再截断成 +N。 */
    wrapChips?: boolean;
    resolveAssetUrl?: (assetId: string) => string | null;
    openExternalUrl?: (url: string) => void;
    /** 记录详情里这一格所属的记录：文件列在详情里直接换文件、移除时要带上行版本。 */
    record?: { readonly rowId: string; readonly version: number } | null;
    translate?: GridTranslateFn;
  }>(),
  {
    record: null,
    presentation: undefined,
    readonly: false,
    wrapChips: false,
    resolveAssetUrl: undefined,
    openExternalUrl: undefined,
    translate: defaultGridMessageTranslate,
  }
);

function tGrid(key: GridMessageKey, params?: Readonly<Record<string, string | number>>): string {
  return formatGridMessage(props.translate, key, params);
}

const displayKind = computed(() => props.registration.displayKind ?? props.column.type);

const formattedText = computed(() =>
  props.registration.formatDisplay(props.value, {
    column: props.column,
    presentationText: props.presentation?.text,
    translate: props.translate,
  })
);

const effectiveChoiceDisplay = computed(() => resolveColumnChoiceDisplay(props.column));

const singleOption = computed(() => {
  if (typeof props.value !== 'string' || props.value.length === 0) return null;
  const matched = props.column.options?.find(opt => opt.id === props.value);
  return {
    name: matched?.name ?? (formattedText.value || props.value),
    category: matched?.category ?? 'todo',
    hasCategory: Boolean(matched?.category),
    tokens: resolveOptionColorTokens(matched?.color),
  };
});

const multiOptions = computed(() => {
  if (!Array.isArray(props.value) || props.value.length === 0) return [];
  const options = props.column.options ?? [];
  return props.value
    .filter((id): id is string => typeof id === 'string' && id.length > 0)
    .map(id => {
      const matched = options.find(opt => opt.id === id);
      return {
        id,
        name: matched?.name ?? id,
        tokens: resolveOptionColorTokens(matched?.color),
      };
    });
});

// 本地写回后，重读窗口前只有目标身份，沿用每个目标显示一个 ID 的行为。
const relationChips = computed<readonly BaseRelationItem[]>(() =>
  props.presentation?.relationItems ??
  parseRelationValue(props.value)?.targets.map(target => ({ ...target, title: target.id })) ?? []
);

const assetsModel = computed(() => {
  const parsed = parseAssetsValue(props.value);
  if (!parsed || parsed.assetIds.length === 0) return null;
  const ordered = parsed.selectedAssetId
    ? [parsed.selectedAssetId, ...parsed.assetIds.filter(id => id !== parsed.selectedAssetId)]
    : [...parsed.assetIds];
  return {
    total: ordered.length,
    visible: ordered.slice(0, 2).map(id => ({
      id,
      url: props.resolveAssetUrl?.(id) ?? null,
      selected: id === parsed.selectedAssetId,
    })),
  };
});

const safeUrl = computed(() => (isSafeClickableUrl(props.value) ? props.value : null));

/** “只显示域名”只改链接上的字；点开、悬停提示、复制仍是完整网址。 */
const urlLinkText = computed(() => {
  if (!safeUrl.value) return '';
  if (props.column.settings?.urlDisplay !== 'domain') return safeUrl.value;
  // mailto: 没有域名部分，照写完整地址。
  return new URL(safeUrl.value).hostname || safeUrl.value;
});

/**
 * 百分比“进度条”：条按 0–100% 画，超过 100% 画满、低于 0 画空，旁边的数字照实写。
 * 存储里 1 表示 100%（与百分比列的合同一致）。
 */
const percentBar = computed(() => {
  if (!showsPercentBar(props.column)) return null;
  if (typeof props.value !== 'number') return null;
  return { fill: Math.min(100, Math.max(0, props.value * 100)) };
});

const ratingIcon = computed(() => props.column.settings?.ratingIcon ?? 'star');
const colorSwatchOnly = computed(() => props.column.settings?.colorDisplay === 'swatch');

/**
 * 评分：已评到的星实心。改型留下的小数或超出上限的旧值不是评分，交给纯文字显示。
 * `empty` 是没评：和 0 分不同，样式上平时不画星，见 baseGridCells.css。
 */
const ratingModel = computed(() => {
  const max = ratingMaxOf(props.column.settings);
  const value = typeof props.value === 'number' ? props.value : null;
  if (value !== null && !isRatingValue(value, props.column.settings)) return null;
  return {
    empty: value === null,
    stars: Array.from({ length: max }, (_, index) => ({
      score: index + 1,
      filled: value !== null && index < value,
    })),
  };
});

/** 颜色：规范色值才画色块，认不出的旧文字只显示文字。 */
const colorItems = computed(() =>
  typeof props.value === 'string' && props.value
    ? splitStoredColors(props.value).map(text => ({
        text,
        swatch: /^#[0-9A-F]{6}$/u.test(text) ? text : null,
      }))
    : []
);

// 电话、邮箱点击是复制，不拨号也不写信（mailto 要宿主放行新协议，有实际需要再加）。
const copied = shallowRef(false);
// “已复制”的勾只停一会儿，告诉人点到了；格子卸载时计时随之取消。
const copiedReset = useTimer();
async function copyValue(): Promise<void> {
  if (!formattedText.value) return;
  await navigator.clipboard.writeText(formattedText.value);
  copied.value = true;
  copiedReset.start(() => {
    copied.value = false;
  }, 1500);
}

const {
  target: imagePreview,
  visible: imagePreviewVisible,
  open: showImagePreview,
  close: closeImagePreview,
} = useGridImagePreview();

function openImagePreview(
  asset: { readonly id: string; readonly url: string | null },
  event: MouseEvent
): void {
  if (!asset.url) return;
  const sourceElement = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
  void showImagePreview({
    src: asset.url,
    alt: tGrid('base.grid.image.thumbnailAlt', { id: asset.id }),
    sourceElement,
  });
}

function onUrlClick(event: MouseEvent): void {
  if (!safeUrl.value) return;
  if (props.openExternalUrl) {
    event.preventDefault();
    props.openExternalUrl(safeUrl.value);
  }
}
</script>

<template>
  <!-- 勾选列：直接渲染共享 CustomCheckbox，单击即时切换 -->
  <span
    v-if="displayKind === 'checkbox'"
    class="base-grid__cell-checkbox"
    data-checkbox-toggle="true"
    :aria-label="tGrid('base.grid.checkbox.toggleAria', { column: column.label })"
  >
    <CustomCheckbox
      :model-value="value === true"
      :disabled="readonly"
      :class-names="{ root: 'base-grid__cell-checkbox-control' }"
    />
  </span>

  <!-- 网址列：合法协议渲染可点击链接，其余按纯文本展示 -->
  <span v-else-if="displayKind === 'url'" class="base-grid__cell-url">
    <a
      v-if="safeUrl"
      class="base-grid__cell-link"
      data-cell-link="true"
      :href="safeUrl"
      target="_blank"
      rel="noopener noreferrer"
      :aria-label="tGrid('base.grid.url.openAria', { url: safeUrl })"
      @click.stop="onUrlClick"
    >
      <span class="base-grid__cell-link-text" :title="urlLinkText === safeUrl ? undefined : safeUrl">{{
        urlLinkText
      }}</span>
      <ExternalLinkIcon class="base-grid__cell-link-icon" />
    </a>
    <span v-else class="base-grid__cell-plain">{{ formattedText }}</span>
  </span>

  <!-- 日期与日期时间：左对齐等宽数字 -->
  <span v-else-if="displayKind === 'date' || displayKind === 'datetime'" class="base-grid__cell-date">
    {{ formattedText }}
  </span>

  <!-- 单选 / 状态列：按列投影的 choiceDisplay 切换“图形加文字”或“标签”画法 -->
  <span
    v-else-if="(displayKind === 'status' || displayKind === 'select') && effectiveChoiceDisplay === 'symbol_text'"
    class="base-grid__cell-status"
    :data-cell-kind="displayKind"
    data-choice-display="symbol_text"
  >
    <template v-if="singleOption">
      <span
        v-if="displayKind === 'status' || singleOption.hasCategory"
        class="base-grid__status-graphic"
        :style="{ color: singleOption.tokens.dot }"
        :data-status-category="singleOption.category"
        aria-hidden="true"
      >
        <ProgressCircleIcon v-if="singleOption.category === 'todo'" progress="empty" />
        <ProgressCircleIcon v-else-if="singleOption.category === 'doing'" progress="half" />
        <ClockIcon v-else-if="singleOption.category === 'review'" />
        <ProgressCircleIcon v-else-if="singleOption.category === 'done'" progress="complete" />
        <SubtractCircleIcon v-else />
      </span>
      <span
        v-else
        class="base-grid__choice-dot"
        :style="{ backgroundColor: singleOption.tokens.dot }"
        aria-hidden="true"
      />
      <span class="base-grid__status-label">{{ singleOption.name }}</span>
    </template>
  </span>

  <span
    v-else-if="displayKind === 'status' || displayKind === 'select'"
    class="base-grid__cell-chips"
    :data-cell-kind="displayKind"
    data-choice-display="tag"
  >
    <TagChip
      v-if="singleOption"
      :label="singleOption.name"
      :background-color="singleOption.tokens.bg"
      text-color="var(--color-text-primary)"
    />
  </span>

  <!-- 多选列“图形加文字”：每个选项一个色点加名字，和单选同一种画法；超出两个同样收成 +N。 -->
  <span
    v-else-if="displayKind === 'multi_select' && effectiveChoiceDisplay === 'symbol_text'"
    class="base-grid__cell-chips base-grid__cell-chips--symbol-text"
    :class="{ 'base-grid__cell-chips--wrap': wrapChips }"
    data-cell-kind="multi_select"
    data-choice-display="symbol_text"
  >
    <span
      v-for="item in wrapChips ? multiOptions : multiOptions.slice(0, 2)"
      :key="item.id"
      class="base-grid__cell-status"
    >
      <span
        class="base-grid__choice-dot"
        :style="{ backgroundColor: item.tokens.dot }"
        aria-hidden="true"
      />
      <span class="base-grid__status-label">{{ item.name }}</span>
    </span>
    <span v-if="!wrapChips && multiOptions.length > 2" class="base-grid__cell-overflow">
      +{{ multiOptions.length - 2 }}
    </span>
  </span>

  <!-- 多选列：表格单行超出两枚收成 +N；详情模式（wrapChips）完整折行展示。 -->
  <span
    v-else-if="displayKind === 'multi_select'"
    class="base-grid__cell-chips"
    :class="{ 'base-grid__cell-chips--wrap': wrapChips }"
    data-cell-kind="multi_select"
  >
    <TagChip
      v-for="item in wrapChips ? multiOptions : multiOptions.slice(0, 2)"
      :key="item.id"
      :label="item.name"
      :background-color="item.tokens.bg"
      text-color="var(--color-text-primary)"
    />
    <span v-if="!wrapChips && multiOptions.length > 2" class="base-grid__cell-overflow">
      +{{ multiOptions.length - 2 }}
    </span>
  </span>

  <!-- 关系列：中性芯片展示目标标题，回收站目标明确标示 -->
  <span
    v-else-if="displayKind === 'relation'"
    class="base-grid__cell-chips"
    :class="{ 'base-grid__cell-chips--wrap': wrapChips }"
    data-cell-kind="relation"
  >
    <span
      v-for="chip in wrapChips ? relationChips : relationChips.slice(0, 2)"
      :key="`${chip.kind}:${chip.id}`"
      class="base-grid__relation-chip"
      :class="{ 'base-grid__relation-chip--trashed': chip.inTrash }"
      :data-in-trash="chip.inTrash ? 'true' : undefined"
    >
      <LinkIcon class="base-grid__chip-icon" />
      <span class="base-grid__relation-chip-text">{{ chip.title }}</span>
    </span>
    <span v-if="!wrapChips && relationChips.length > 2" class="base-grid__cell-overflow">
      +{{ relationChips.length - 2 }}
    </span>
  </span>

  <!-- 交给谁：小图标加宿主显示文字 -->
  <span v-else-if="displayKind === 'assignee'" class="base-grid__cell-meta" data-cell-kind="assignee">
    <template v-if="formattedText">
      <DocumentPersonIcon class="base-grid__meta-icon" />
      <span class="base-grid__meta-text">{{ formattedText }}</span>
    </template>
  </span>

  <!-- 周期：规则或下次执行时间，文字由登记项按列设置算好 -->
  <span
    v-else-if="displayKind === 'recurrence'"
    class="base-grid__cell-meta"
    data-cell-kind="recurrence"
  >
    <template v-if="formattedText">
      <ClockIcon class="base-grid__meta-icon" />
      <span class="base-grid__meta-text">{{ formattedText }}</span>
    </template>
  </span>

  <!-- 图片列：显示缩略图与多图角标；点击缩略图打开大图预览 -->
  <span v-else-if="displayKind === 'image'" class="base-grid__cell-images" data-cell-kind="image">
    <template v-if="assetsModel">
      <template v-for="asset in assetsModel.visible" :key="asset.id">
        <button
          v-if="asset.url"
          type="button"
          class="base-grid__thumb base-grid__thumb--clickable"
          :class="{ 'base-grid__thumb--selected': asset.selected }"
          :data-asset-id="asset.id"
          data-image-preview-trigger="true"
          :aria-label="tGrid('base.grid.image.previewAria', { id: asset.id })"
          @mousedown.stop
          @dblclick.stop
          @click.stop="openImagePreview(asset, $event)"
        >
          <img
            class="base-grid__thumb-img"
            :src="asset.url"
            :alt="tGrid('base.grid.image.thumbnailAlt', { id: asset.id })"
            loading="lazy"
          />
        </button>
        <span
          v-else
          class="base-grid__thumb"
          :class="{ 'base-grid__thumb--selected': asset.selected }"
          :data-asset-id="asset.id"
        >
          <ImageIcon class="base-grid__thumb-fallback" />
        </span>
      </template>
      <span v-if="assetsModel.total > 2" class="base-grid__cell-overflow">
        +{{ assetsModel.total - 2 }}
      </span>
    </template>
    <span
      v-else-if="!readonly && canChooseImage"
      class="base-grid__image-empty-trigger"
      data-image-add-trigger="true"
    >
      <AddIcon class="base-grid__image-empty-icon" />
      <span>{{ tGrid('base.grid.image.add') }}</span>
    </span>
    <ImagePreviewModal
      v-if="imagePreview"
      :is-visible="imagePreviewVisible"
      :src="imagePreview.src"
      :alt="imagePreview.alt"
      :source-element="imagePreview.sourceElement"
      @close="closeImagePreview"
    />
  </span>

  <!-- 文件列：只记本机文件在哪；状态查询、打开、确认都由表格页提供的文件链接运行时处理 -->
  <FileLinksCell
    v-else-if="displayKind === 'file'"
    :value="value"
    :readonly="readonly"
    :wrap-chips="wrapChips"
    :record="record ? { rowId: record.rowId, columnId: column.id, version: record.version } : null"
    :translate="translate"
  />

  <!-- 评分：一排星，点星由网格经登记项的 resolveClickValue 写入 -->
  <span
    v-else-if="displayKind === 'rating' && ratingModel"
    class="base-grid__cell-rating"
    :class="{ 'base-grid__cell-rating--empty': ratingModel.empty }"
    data-cell-kind="rating"
    :data-readonly="readonly ? 'true' : undefined"
    :aria-label="formattedText || undefined"
    :title="readonly ? undefined : tGrid('base.grid.rating.clearHint')"
  >
    <span
      v-for="star in ratingModel.stars"
      :key="star.score"
      class="base-grid__rating-star"
      :class="{ 'base-grid__rating-star--filled': star.filled }"
      :data-rating-star="readonly ? undefined : star.score"
      :aria-label="tGrid('base.grid.rating.starAria', { score: star.score })"
    >
      <EllipseIcon v-if="ratingIcon === 'dot'" />
      <StarIcon v-else :filled="star.filled" />
    </span>
  </span>

  <!-- 颜色：色块加色值，一格可有几种颜色 -->
  <span
    v-else-if="displayKind === 'color'"
    class="base-grid__cell-chips"
    :class="{ 'base-grid__cell-chips--wrap': wrapChips }"
    data-cell-kind="color"
  >
    <span
      v-for="(item, idx) in wrapChips ? colorItems : colorItems.slice(0, 2)"
      :key="`${idx}:${item.text}`"
      class="base-grid__color-item"
    >
      <span
        v-if="item.swatch"
        class="base-grid__color-swatch"
        :title="colorSwatchOnly ? item.text : undefined"
        :style="{ backgroundColor: item.swatch }"
        aria-hidden="true"
      />
      <span v-if="!colorSwatchOnly || !item.swatch" class="base-grid__color-text">{{ item.text }}</span>
    </span>
    <span v-if="!wrapChips && colorItems.length > 2" class="base-grid__cell-overflow">
      +{{ colorItems.length - 2 }}
    </span>
  </span>

  <!-- 电话、邮箱：点击复制 -->
  <span
    v-else-if="(displayKind === 'phone' || displayKind === 'email') && formattedText"
    class="base-grid__cell-copyable"
    :data-cell-kind="displayKind"
  >
    <button
      type="button"
      class="base-grid__cell-copy"
      data-cell-copy="true"
      :aria-label="tGrid('base.grid.copyValue.aria', { value: formattedText })"
      :title="copied ? tGrid('base.grid.copyValue.done') : undefined"
      @click.stop="copyValue"
    >
      <span class="base-grid__cell-copy-text">{{ formattedText }}</span>
      <CheckmarkIcon v-if="copied" class="base-grid__cell-copy-icon" data-copied="true" />
      <CopyIcon v-else class="base-grid__cell-copy-icon" />
    </button>
  </span>

  <!-- 百分比“进度条”：格内画条，数字照实写在右边 -->
  <span
    v-else-if="displayKind === 'number' && percentBar"
    class="base-grid__cell-percent-bar"
    data-cell-kind="percent"
    data-percent-display="bar"
  >
    <span class="base-grid__percent-track" aria-hidden="true">
      <span class="base-grid__percent-fill" :style="{ width: `${percentBar.fill}%` }" />
    </span>
    <span class="base-grid__percent-text">{{ formattedText }}</span>
  </span>

  <span v-else class="base-grid__cell-plain">{{ formattedText }}</span>
</template>
