import type { SharedComponentMessageKey } from './sharedComponentMessageCatalog';

/* 文案 key 保留现有 shared.* 身份，避免抽包迁移改变应用翻译目录。 */
export type { SharedComponentMessageKey };

export type SharedComponentMessageParamValue = string | number;
export type SharedComponentMessageParams = Readonly<
  Record<string, SharedComponentMessageParamValue>
>;

export type SharedColorMessageKey = Extract<
  SharedComponentMessageKey,
  `shared.color.${string}`
>;

export type SharedComponentMessageResolver = (
  key: SharedComponentMessageKey,
  params?: SharedComponentMessageParams
) => string;
