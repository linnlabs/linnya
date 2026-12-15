import type { HistoryTimeInput } from '@app/schemas';
import type { Ref } from 'vue';

export const SUPPORTED_LINNYA_LOCALES = ['zh-CN', 'en-US'] as const;

export type LinnyaLocale = (typeof SUPPORTED_LINNYA_LOCALES)[number];
export type MessageParamValue = string | number;
export type MessageParams = Readonly<Record<string, MessageParamValue>>;

export type LocalizedText =
  | string
  | {
      readonly key: string;
      readonly fallback: string;
      readonly params?: MessageParams;
    };

export type MessageCatalog = Readonly<Record<string, string>>;
export type MessageCatalogsByLocale = Readonly<Partial<Record<LinnyaLocale, MessageCatalog>>>;

export declare function formatStorageBytes(byteSize: number, locale: string): string;

export interface MessageCatalogContribution {
  readonly owner: string;
  readonly catalogs: MessageCatalogsByLocale;
}

export declare function registerMessageCatalogs(contribution: MessageCatalogContribution): void;
export declare function unregisterMessageCatalogOwner(owner: string): void;
export declare function resolveLocalizedText(text: LocalizedText, options: {
  readonly locale: LinnyaLocale;
  readonly fallbackLocale: LinnyaLocale;
  readonly resolveMessage: (locale: LinnyaLocale, key: string) => string | null;
}): string;
export declare function resolveRegisteredMessage(locale: LinnyaLocale, key: string): string | null;
export declare function useLocalizationStore(): {
  readonly currentLocale: LinnyaLocale;
  readonly fallbackLocale: LinnyaLocale;
};
export declare function useLocalization(): {
  readonly currentLocale: import('vue').ComputedRef<LinnyaLocale>;
  readonly fallbackLocale: import('vue').ComputedRef<LinnyaLocale>;
  readonly t: (text: LocalizedText) => string;
  readonly message: (key: string, fallback: string, params?: MessageParams) => string;
  readonly changeLocale: (locale: LinnyaLocale) => void;
};

export interface UseHistoryTimeResult {
  /** 共用时钟（毫秒），每 30 秒走一次；不经模板渲染的 DOM 可以 watch 它重画。 */
  readonly now: Readonly<Ref<number>>;
  /** 列表短写法：刚刚 / 12 分钟前 / 14:32 / 昨天 14:32 / 11月9日 / 2025年11月9日；随时钟与语言更新。 */
  readonly historyTime: (value: HistoryTimeInput | null | undefined) => string;
  /** 完整写法：2026年11月9日 14:32；悬停提示、详情用。 */
  readonly historyDateTime: (value: HistoryTimeInput | null | undefined) => string;
  /** 计划时刻：今天 09:00 / 明天 09:00 / 11月27日 周五 10:00；定时任务的下次运行与计划时间用。 */
  readonly scheduledTime: (value: HistoryTimeInput | null | undefined) => string;
  /** 计划日期：11月30日 / 2027年1月3日。 */
  readonly scheduledDate: (value: HistoryTimeInput | null | undefined) => string;
}

export declare function useHistoryTime(): UseHistoryTimeResult;
