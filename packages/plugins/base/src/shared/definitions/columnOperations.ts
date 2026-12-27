import type { BaseColumnRole, BaseColumnOptionInput } from './taskColumns';
import type { BaseGenerationSettings } from './generation';
import type { SemanticSelectOption } from '@app/schemas/semantic-field-values';
import type { SemanticFieldTypePreview } from '@plugin/backend/semanticFields';
import type { BaseColumnTypeId } from './columnTypes';
import type { BaseCommandReceipt } from './view';
import type { BaseColumn } from '../features/baseDocument/layout';

export type BaseColumnOption = Omit<SemanticSelectOption, 'id' | 'category'> & {
  readonly id?: string;
  /** 显示投影可把任务状态列的不领取标记换算为 triage；存储与命令行合同仍使用普通五类。 */
  readonly category?: SemanticSelectOption['category'] | 'triage';
};
export const BASE_CHOICE_DISPLAYS = ['symbol_text', 'tag'] as const;
export type BaseChoiceDisplay = (typeof BASE_CHOICE_DISPLAYS)[number];
/** 能切换“图形加文字 / 标签”的列。前端菜单、对话框和后端写入、投影都按这一处判断。 */
export type BaseChoiceDisplayColumnType = 'select' | 'multi_select' | 'status';
export function isChoiceDisplayColumnType(
  type: BaseColumnTypeId
): type is BaseChoiceDisplayColumnType {
  return type === 'select' || type === 'multi_select' || type === 'status';
}
/** 货币列可选的币种（常用的十二种）。一列一种币种，不做汇率换算；符号和默认小数位按 Intl 的货币规则。 */
export const BASE_CURRENCY_CODES = [
  'CNY',
  'USD',
  'EUR',
  'GBP',
  'JPY',
  'HKD',
  'TWD',
  'KRW',
  'SGD',
  'AUD',
  'CAD',
  'CHF',
] as const;
export type BaseCurrencyCode = (typeof BASE_CURRENCY_CODES)[number];
/**
 * 日期与日期时间列的日期写法，第一项是默认（与旧表的显示相同）。只改显示：存储、筛选、排序、
 * 命令行读出的值都不变。美式是“月/日/年”，欧式是“日/月/年”，相对是“今天 / 3 天后”，7 天以外用长格式。
 */
export const BASE_DATE_FORMATS = ['standard', 'slash', 'long', 'us', 'eu', 'relative'] as const;
export type BaseDateFormat = (typeof BASE_DATE_FORMATS)[number];
/** 日期时间列的钟点写法，默认 24 小时。 */
export const BASE_TIME_FORMATS = ['24h', '12h'] as const;
export type BaseTimeFormat = (typeof BASE_TIME_FORMATS)[number];
/** 百分比列显示成数字，或在格子里画进度条（超过 100% 画满，数字照实写）。 */
export const BASE_PERCENT_DISPLAYS = ['number', 'bar'] as const;
export type BasePercentDisplay = (typeof BASE_PERCENT_DISPLAYS)[number];
/** 评分列的图标。只列图标库里已有的图形：心形、旗子还没有，收录后再加。 */
export const BASE_RATING_ICONS = ['star', 'dot'] as const;
export type BaseRatingIcon = (typeof BASE_RATING_ICONS)[number];
/** 网址列显示完整网址或只显示域名；点开、复制、命令行读出的仍是完整网址。 */
export const BASE_URL_DISPLAYS = ['full', 'domain'] as const;
export type BaseUrlDisplay = (typeof BASE_URL_DISPLAYS)[number];
/** 颜色列显示色块加色值，或只显示色块。 */
export const BASE_COLOR_DISPLAYS = ['swatch_text', 'swatch'] as const;
export type BaseColorDisplay = (typeof BASE_COLOR_DISPLAYS)[number];
/** 周期列显示规则（“每周一 09:00”），或下次执行时间。 */
export const BASE_RECURRENCE_DISPLAYS = ['rule', 'next'] as const;
export type BaseRecurrenceDisplay = (typeof BASE_RECURRENCE_DISPLAYS)[number];
export const BASE_RATING_MAX_RANGE = { min: 3, max: 10, default: 5 } as const;
/**
 * 自动编号补零位数。1 位就是不补零，界面把它叫“不补零”并存成不设；合同仍收 1，
 * 已经存了 digits: 1 的布局照常能读。最多 10 位，再长的号码人已经读不过来。
 */
export const BASE_AUTONUMBER_DIGITS_RANGE = { min: 1, max: 10 } as const;
/**
 * 数字、货币、百分比的小数位。合同、两处设置框的选项和命令行说明都读这一处。
 * 上限沿用合同一直接受的 20（命令行早就能写到 20），收窄会让已存的表读不出来。
 */
export const BASE_DECIMAL_PLACES_RANGE = { min: 0, max: 20 } as const;
/** 小数位的选项：从范围逐一列出，两处设置框共用，不各写一份。 */
export const BASE_DECIMAL_PLACE_CHOICES: readonly number[] = Array.from(
  { length: BASE_DECIMAL_PLACES_RANGE.max - BASE_DECIMAL_PLACES_RANGE.min + 1 },
  (_, i) => BASE_DECIMAL_PLACES_RANGE.min + i
);
/** 数字前后缀与自动编号前缀的最长字数；合同校验、设置框输入上限和命令行说明都读这一处。 */
export const BASE_AFFIX_MAX_LENGTH = 40;
/** 各列类型能用哪些键见 BASE_COLUMN_FORMAT_KEYS。 */
export interface BaseColumnFormat {
  readonly multiline?: boolean;
  readonly decimalPlaces?: number;
  /** 千分位。数字列省略时不分组；货币列省略时分组（与记账习惯一致）。 */
  readonly useGrouping?: boolean;
  /** 数字列大数缩写：中文界面写万、亿，英文界面写 K、M、B。只改显示，复制和命令行读出的仍是完整数字。 */
  readonly abbreviate?: boolean;
  /** 数字列的单位前缀；自动编号的号码前缀（例如 `HT-`）。 */
  readonly prefix?: string;
  readonly suffix?: string;
  /** 货币列的币种，省略时为人民币。 */
  readonly currency?: BaseCurrencyCode;
  /** 评分上限，3–10，省略时为 5。 */
  readonly ratingMax?: number;
  /** 自动编号补零到几位，省略时不补零。 */
  readonly digits?: number;
  /** 日期、日期时间列的日期写法，省略时为 standard。 */
  readonly dateFormat?: BaseDateFormat;
  /** 日期时间列的钟点写法，省略时为 24h。 */
  readonly timeFormat?: BaseTimeFormat;
  /** 百分比列，省略时为 number。 */
  readonly percentDisplay?: BasePercentDisplay;
  /** 评分列图标，省略时为 star。 */
  readonly ratingIcon?: BaseRatingIcon;
  /** 网址列，省略时为 full。 */
  readonly urlDisplay?: BaseUrlDisplay;
  /** 颜色列，省略时为 swatch_text。 */
  readonly colorDisplay?: BaseColorDisplay;
  /** 周期列，省略时为 rule。 */
  readonly recurrenceDisplay?: BaseRecurrenceDisplay;
}
export interface BaseColumnPlacement {
  readonly anchorColumnId: string;
  readonly side: 'left' | 'right';
}
export interface BaseColumnTarget {
  readonly containerId: string;
  readonly columnId: string;
  /** 旧绑定首次管理时指定真实所属标签；已登记的绑定可省略。 */
  readonly tagId?: string;
}
export type BaseColumnTypeTarget = BaseColumnTarget & {
  readonly taskRole?: BaseColumnRole;
  readonly type: BaseColumnTypeId;
};
export interface BaseColumnConfirmation {
  /** 确认沿用预览观察到的布局版本。 */
  readonly expectedLayoutRevision: number;
  readonly definitionRevision: number;
  readonly impactKey: string;
  /** select 和 status 共享存储，确认还须与预览时的呈现类型一致。 */
  readonly taskRole?: BaseColumnRole;
  readonly type: BaseColumnTypeId;
}
export type BaseColumnPreview = SemanticFieldTypePreview & BaseColumnConfirmation;
/**
 * 关系列的目标：选本项目的一张表（只能关联它的记录），或不限目标。
 * 建关系列和把别的列改成关系列都必须二选一；其他类型两项都不能带。
 */
export interface BaseRelationTargetChoice {
  /** 关系列按目标表的标签核验引用。 */
  readonly targetTableId?: string;
  /** 不限目标：同一格可关联本项目的文档和任意表的记录（例如任务依据：章纲文档加人物卡记录），不要求目标带特定表的记录标签。 */
  readonly anyTarget?: true;
}
export type BaseColumnMutation = { readonly expectedLayoutRevision: number } & (
  | (BaseRelationTargetChoice & {
      readonly kind: 'create';
      readonly containerId: string;
      readonly tagId?: string;
      readonly viewId: string | null;
      readonly placement?: BaseColumnPlacement;
      readonly taskRole?: BaseColumnRole;
      readonly type: BaseColumnTypeId;
      /** 界面可把生成设置和结果字段一次建好。 */
      readonly generation?: BaseGenerationSettings;
      readonly name: string;
      readonly options?: readonly Omit<BaseColumnOptionInput, 'id'>[];
      /** 建列时一并保存显示设置，例如评分上限、编号前缀；可用的键随类型而定。 */
      readonly settings?: BaseColumnFormat;
      readonly allowSimilar?: boolean;
    })
  | (BaseColumnTarget & {
      readonly kind: 'rename';
      readonly name: string;
      readonly allowSimilar?: boolean;
    })
  | (BaseColumnTarget & { readonly kind: 'display'; readonly choiceDisplay: BaseChoiceDisplay })
  | (BaseColumnTarget & { readonly kind: 'format'; readonly settings: BaseColumnFormat })
  | (BaseColumnTarget & {
      readonly kind: 'duplicate';
      readonly viewId: string;
      readonly allowSimilar?: boolean;
    })
  | (BaseColumnTarget & { readonly kind: 'remove' })
  | (BaseColumnTarget & {
      readonly kind: 'options';
      readonly options: readonly BaseColumnOptionInput[];
    })
  | (BaseColumnTypeTarget &
      BaseRelationTargetChoice & {
        readonly kind: 'confirm';
        readonly confirmation: BaseColumnConfirmation;
      })
  | { readonly kind: 'undo'; readonly containerId: string; readonly changeId: string }
  | (BaseColumnTarget & { readonly kind: 'unique'; readonly unique: boolean })
  /** 列权限。只有界面上的人能改，否则 Agent 能自己给自己放权。 */
  | (BaseColumnTarget & { readonly kind: 'agentAccess'; readonly agentEditable: boolean })
  /** 自动录入列锁定。仅限用户在界面中开关，避免普通 Agent 自行解锁。 */
  | (BaseColumnTarget & { readonly kind: 'ingestLock'; readonly locked: boolean })
);
export interface BaseColumnChangeResult {
  readonly unique?: boolean;
  readonly locked?: boolean;
  readonly columnId: string;
  readonly revision: number;
  /** 新建字段与已撤回的操作没有可撤回批次。 */
  readonly changeId: string | null;
  /** 编辑中的格子需要立即取得宿主分配的稳定选项 ID。 */
  readonly options?: readonly SemanticSelectOption[];
  /**
   * 改型（confirm）成功后本表这一列的活动投影，其他操作不带。改型会换掉显示设置和选项，
   * 换成什么由后端决定（例如改回原类型会恢复原来的格式），编辑列对话框据此接着编辑，不自己推算。
   */
  readonly column?: BaseColumn;
  readonly savedFiltersSkipped?: number;
  readonly skippedTaskRole?: BaseColumnRole;
  readonly message?: string;
  readonly strandedTasks?: BaseStrandedTasks;
  readonly unclaimableOptionIds?: readonly string[];
}
export type BaseColumnCreateSpec = Omit<
  Extract<BaseColumnMutation, { kind: 'create' }>,
  'kind' | 'containerId' | 'expectedLayoutRevision' | 'generation'
>;
export interface BaseCreateColumnsRequest {
  readonly containerId: string;
  readonly expectedLayoutRevision: number;
  readonly columns: readonly BaseColumnCreateSpec[];
}
export interface BaseCreateColumnsResult {
  readonly columns: readonly { readonly columnId: string; readonly name: string }[];
  readonly revision: number;
}
/** 设为任务状态或直接写状态时，缺少领取或交付记录的行数。只提示，不阻止提交。 */
export interface BaseStrandedTasks {
  /** 进行中却没有领取者。 */
  readonly doing: number;
  /** 待审核却没有交付记录。 */
  readonly review: number;
  readonly message: string;
}
export interface BaseColumnOperations {
  createMany(
    request: BaseCreateColumnsRequest
  ): Promise<BaseCommandReceipt<BaseCreateColumnsResult>>;
  listTags(containerId: string): Promise<readonly { readonly id: string; readonly name: string }[]>;
  previewType(request: BaseColumnTypeTarget): Promise<BaseCommandReceipt<BaseColumnPreview>>;
  apply(request: BaseColumnMutation): Promise<BaseCommandReceipt<BaseColumnChangeResult>>;
}
