<script setup lang="ts">
import {
  CustomSelect,
  CustomTextInput,
  Switch,
  type CustomSelectOption,
} from '@linnya/renderer-ui';
import {
  BASE_AFFIX_MAX_LENGTH,
  BASE_AUTONUMBER_DIGITS_RANGE,
  BASE_CURRENCY_CODES,
  BASE_DECIMAL_PLACE_CHOICES,
  BASE_RATING_MAX_RANGE,
  type BaseColumnFormat,
  type BaseCurrencyCode,
} from '@plugin/base/shared';
import { computed } from 'vue';
import {
  currencyDecimals,
  currencyOf,
  currencySymbol,
  formatAutonumber,
  formatCurrency,
  formatPercent,
  ratingAgentText,
  ratingMaxOf,
} from '../../../../shared/features/displayColumns/displayValues';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridMessageKey,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { DisplaySettingsColumnType } from '../functions/columnFormat';
import { currencyName } from '../definitions/columnFormatMessages';

/**
 * 货币、百分比、评分、自动编号四种列的显示设置。新建列和编辑列共用这一份，
 * 只编辑设置草稿；什么时候提交、怎么比较是否改动由调用方决定。
 */

const props = withDefaults(
  defineProps<{
    type: DisplaySettingsColumnType;
    settings: BaseColumnFormat;
    disabled?: boolean;
    translate?: GridTranslateFn;
  }>(),
  { disabled: false, translate: defaultGridMessageTranslate }
);

const emit = defineEmits<{ 'update:settings': [settings: BaseColumnFormat] }>();

function tGrid(key: GridMessageKey, params?: Readonly<Record<string, string | number>>): string {
  return formatGridMessage(props.translate, key, params);
}

/** 设为 undefined 表示回到默认；提交前由 columnFormatOf 去掉没设的键。 */
function patch(next: BaseColumnFormat): void {
  emit('update:settings', { ...props.settings, ...next });
}

function isCurrencyCode(value: string): value is BaseCurrencyCode {
  return BASE_CURRENCY_CODES.some(code => code === value);
}

function onCurrency(raw: string): void {
  if (isCurrencyCode(raw)) patch({ currency: raw });
}

const AUTO = 'auto';

const currencyOptions = computed<readonly CustomSelectOption<string>[]>(() =>
  BASE_CURRENCY_CODES.map(code => ({
    value: code,
    text: `${currencySymbol(code)}  ${currencyName(props.translate, code)}`,
  }))
);

// 货币没设小数位时按币种习惯（多数 2 位，日元、韩元 0 位），不给“自动”；百分比没设时最多显示两位，给“自动”。
const decimalOptions = computed<readonly CustomSelectOption<string>[]>(() => [
  ...(props.type === 'percent'
    ? [{ value: AUTO, text: tGrid('base.grid.column.format.decimalAuto') }]
    : []),
  ...BASE_DECIMAL_PLACE_CHOICES.map(n => ({ value: String(n), text: String(n) })),
]);

const decimalValue = computed(() => {
  const decimals = props.settings.decimalPlaces;
  if (decimals !== undefined) return String(decimals);
  return props.type === 'currency' ? String(currencyDecimals(props.settings)) : AUTO;
});

function onDecimals(raw: string): void {
  if (raw === AUTO) {
    patch({ decimalPlaces: undefined });
    return;
  }
  patch({ decimalPlaces: Number(raw) });
}

const ratingOptions = computed<readonly CustomSelectOption<string>[]>(() =>
  Array.from({ length: BASE_RATING_MAX_RANGE.max - BASE_RATING_MAX_RANGE.min + 1 }, (_, i) => {
    const value = String(BASE_RATING_MAX_RANGE.min + i);
    return { value, text: value };
  })
);

// 选项直接取合同的范围；最少的 1 位就是不补零，选它时存成不设，和从没设过一样。
const { min: noPadding, max: maxDigits } = BASE_AUTONUMBER_DIGITS_RANGE;
const digitOptions = computed<readonly CustomSelectOption<string>[]>(() =>
  Array.from({ length: maxDigits - noPadding + 1 }, (_, i) => {
    const value = String(noPadding + i);
    return {
      value,
      text: i === 0 ? tGrid('base.grid.column.format.digitsNone') : value,
    };
  })
);

function onDigits(raw: string): void {
  const digits = Number(raw);
  patch({ digits: digits === noPadding ? undefined : digits });
}

function onPrefix(raw: string): void {
  if (raw === '') {
    patch({ prefix: undefined });
    return;
  }
  patch({ prefix: raw });
}

/** 货币千分位默认开；打开时写回“没设”，和从没改过的列比较相等。 */
function onCurrencyGrouping(on: boolean): void {
  patch({ useGrouping: on ? undefined : false });
}

// 每种列给两个有代表性的样例，负数、超过 100% 这类边界一眼能看到。
const PREVIEW: Readonly<Record<DisplaySettingsColumnType, (settings: BaseColumnFormat) => string>> = {
  currency: settings => `${formatCurrency(1234567.5, settings)} / ${formatCurrency(-12, settings)}`,
  percent: settings => `${formatPercent(0.256, settings)} / ${formatPercent(1.2, settings)}`,
  rating: settings => ratingAgentText(ratingMaxOf(settings) - 1, settings),
  autonumber: settings => `${formatAutonumber(1, settings)} / ${formatAutonumber(12, settings)}`,
};
const previewText = computed(() => PREVIEW[props.type](props.settings));
</script>

<template>
  <div class="base-grid__display-settings" :data-display-settings="type">
    <label v-if="type === 'currency'" class="base-grid__dialog-field">
      <span class="base-grid__dialog-field-label">
        {{ tGrid('base.grid.column.format.currencyLabel') }}
      </span>
      <CustomSelect
        :model-value="currencyOf(settings)"
        :options="currencyOptions"
        :disabled="disabled"
        use-portal-to-body
        data-format-currency="true"
        @update:model-value="val => onCurrency(String(val))"
      />
    </label>

    <label v-if="type === 'currency' || type === 'percent'" class="base-grid__dialog-field">
      <span class="base-grid__dialog-field-label">
        {{ tGrid('base.grid.column.format.decimalLabel') }}
      </span>
      <CustomSelect
        :model-value="decimalValue"
        :options="decimalOptions"
        :disabled="disabled"
        use-portal-to-body
        data-format-decimals="true"
        @update:model-value="val => onDecimals(String(val))"
      />
    </label>

    <div v-if="type === 'currency'" class="base-grid__format-switch-row">
      <span class="base-grid__dialog-field-label">
        {{ tGrid('base.grid.column.format.groupingLabel') }}
      </span>
      <Switch
        :model-value="settings.useGrouping !== false"
        :disabled="disabled"
        :ariaLabel="tGrid('base.grid.column.format.groupingLabel')"
        data-format-grouping="true"
        @update:model-value="onCurrencyGrouping"
      />
    </div>

    <label v-if="type === 'rating'" class="base-grid__dialog-field">
      <span class="base-grid__dialog-field-label">
        {{ tGrid('base.grid.column.format.ratingMaxLabel') }}
      </span>
      <CustomSelect
        :model-value="String(ratingMaxOf(settings))"
        :options="ratingOptions"
        :disabled="disabled"
        use-portal-to-body
        data-format-rating-max="true"
        @update:model-value="val => patch({ ratingMax: Number(val) })"
      />
    </label>

    <template v-if="type === 'autonumber'">
      <div class="base-grid__format-affix-grid">
        <label class="base-grid__dialog-field">
          <span class="base-grid__dialog-field-label">
            {{ tGrid('base.grid.column.format.prefixLabel') }}
          </span>
          <CustomTextInput
            control-class="base-table-text-control"
            :model-value="settings.prefix ?? ''"
            :placeholder="tGrid('base.grid.column.format.autonumberPrefixPlaceholder')"
            :disabled="disabled"
            :maxlength="BASE_AFFIX_MAX_LENGTH"
            data-format-prefix="true"
            @update:model-value="onPrefix"
          />
        </label>
        <label class="base-grid__dialog-field">
          <span class="base-grid__dialog-field-label">
            {{ tGrid('base.grid.column.format.digitsLabel') }}
          </span>
          <CustomSelect
            :model-value="String(settings.digits ?? noPadding)"
            :options="digitOptions"
            :disabled="disabled"
            use-portal-to-body
            data-format-digits="true"
            @update:model-value="val => onDigits(String(val))"
          />
        </label>
      </div>
      <p class="base-grid__dialog-hint">{{ tGrid('base.grid.column.format.autonumberHint') }}</p>
    </template>

    <div class="base-grid__format-preview" data-format-preview="true">
      <span class="base-grid__format-preview-label">
        {{ tGrid('base.grid.column.format.previewLabel') }}
      </span>
      <span class="base-grid__format-preview-value">{{ previewText }}</span>
    </div>
  </div>
</template>
