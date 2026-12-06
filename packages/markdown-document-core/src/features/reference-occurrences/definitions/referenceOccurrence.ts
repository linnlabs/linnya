import type { ReferenceJsonObject } from '../../../references';

/** 一处出现的前后文：hit 是这一处本身（引用标签的文字或提到名字的那几个字），前后各一句左右。 */
export interface OccurrenceContext {
  /** 截掉了前文时以“…”开头。 */
  readonly before: string;
  readonly hit: string;
  /** 截掉了后文时以“…”结尾。 */
  readonly after: string;
}

/** 正文里一个引用出现的位置。 */
export interface ReferenceOccurrence {
  readonly referenceId: string;
  /** 所在根块，跳过去时滚到这里。 */
  readonly rootBlockId: string;
  readonly context: OccurrenceContext;
}

/**
 * 正文里一处写到了文档名、但没有建成引用的文字。
 * 用“根块 + 块内第几处”定位：设为引用和跳过去选中都按同一套查找规则重新找到它，不存字符偏移。
 */
export interface TextMention {
  readonly rootBlockId: string;
  readonly ordinal: number;
  readonly context: OccurrenceContext;
}

/** 行内节点在前后文里显示成什么字：引用显示目标标题，公式显示源码等，由调用方决定。 */
export type InlineAtomText = (node: ReferenceJsonObject) => string;
