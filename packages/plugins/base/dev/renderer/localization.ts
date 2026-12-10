import { computed, ref } from 'vue';
import {
  formatHistoryDateTime,
  formatHistoryTime,
  formatScheduledDate,
  formatScheduledTime,
  type HistoryTimeInput,
} from '@app/schemas';
import type {
  LinnyaLocale,
  LocalizedText,
  MessageCatalogContribution,
  MessageParams,
  UseHistoryTimeResult,
} from '@app/localization';

/**
 * 独立开发页里 `@app/localization` 的替身。
 *
 * 正式页面由宿主按 plugin://host/app-localization.js 注入这个模块；开发页没有宿主，
 * 只按中文显示插件自己登记的文案，时间用 `@app/schemas` 的跨端统一写法。
 * 只实现表格插件用到的入口，宿主的语言切换、偏好存储不在这里复刻。
 */
const locale: LinnyaLocale = 'zh-CN';
const messages = new Map<string, string>();

export function registerMessageCatalogs({ catalogs }: MessageCatalogContribution) {
  for (const [key, text] of Object.entries(catalogs[locale] ?? {})) messages.set(key, text);
}

// 与宿主的 interpolateMessage 同一种占位写法：{name}，缺参数时保留原样。
function interpolate(template: string, params?: MessageParams) {
  return template.replace(/\{([A-Za-z0-9_.-]+)\}/g, (match, key: string) =>
    params?.[key] === undefined ? match : String(params[key])
  );
}

export function useLocalization() {
  const message = (key: string, fallback: string, params?: MessageParams) =>
    interpolate(messages.get(key) ?? fallback, params);
  return {
    currentLocale: computed(() => locale),
    fallbackLocale: computed(() => locale),
    t: (text: LocalizedText) =>
      typeof text === 'string' ? text : message(text.key, text.fallback, text.params),
    message,
    changeLocale: () => {},
  };
}

export function useHistoryTime(): UseHistoryTimeResult {
  const now = ref(Date.now());
  const options = () => ({ locale, now: now.value });
  return {
    now,
    historyTime: (value: HistoryTimeInput | null | undefined) =>
      formatHistoryTime(value, options()),
    historyDateTime: (value: HistoryTimeInput | null | undefined) =>
      formatHistoryDateTime(value, { locale }),
    scheduledTime: (value: HistoryTimeInput | null | undefined) =>
      formatScheduledTime(value, options()),
    scheduledDate: (value: HistoryTimeInput | null | undefined) =>
      formatScheduledDate(value, options()),
  };
}
