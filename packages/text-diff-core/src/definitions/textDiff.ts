export const DEFAULT_TEXT_DIFF_MAX_INPUT_BYTES = 2 * 1024 * 1024;
export const DEFAULT_TEXT_DIFF_MAX_INPUT_LINES = 40_000;
export const DEFAULT_TEXT_DIFF_TIMEOUT_SECONDS = 1.0;

export type TextDiffErrorCode = 'input_too_large' | 'too_many_lines' | 'diff_timeout';

/** 纯文本 Diff 超出输入字节、行数或计算时间预算时抛出的确定错误。 */
export class TextDiffError extends Error {
  readonly code: TextDiffErrorCode;

  constructor(code: TextDiffErrorCode, message: string) {
    super(message);
    this.name = 'TextDiffError';
    this.code = code;
  }
}

export interface TextDiffLimits {
  readonly maxInputBytes: number;
  readonly maxLines: number;
  readonly timeoutSeconds: number;
}

export type LineEndingPolicy = 'normalize' | 'preserve';

export interface UnifiedLineDiffOptions {
  readonly fromLabel?: string;
  readonly toLabel?: string;
  readonly contextLines?: number;
  readonly lineEndingPolicy?: LineEndingPolicy;
  readonly limits?: Partial<TextDiffLimits>;
}

export interface UnifiedLineDiffResult {
  readonly changed: boolean;
  /** 标准 GNU unified diff；两版内容一致时为空串。 */
  readonly unifiedDiff: string;
  readonly addedLines: number;
  readonly removedLines: number;
  readonly hunkCount: number;
  readonly lineEndingChanged: boolean;
  readonly fromTrailingNewline: boolean;
  readonly toTrailingNewline: boolean;
  readonly fromLines: number;
  readonly toLines: number;
  readonly normalizedLineEndings: boolean;
}

export type PlainTextDiffOperation = 'equal' | 'insert' | 'delete';

export interface PlainTextDiffSegment {
  readonly type: PlainTextDiffOperation;
  readonly text: string;
}

export interface PlainTextDiffOptions {
  readonly timeoutSeconds?: number;
  readonly efficiencyCleanup?: boolean;
  readonly simpleFastPath?: boolean;
}

export interface TextDiffStats {
  readonly insertCount: number;
  readonly deleteCount: number;
  readonly insertChars: number;
  readonly deleteChars: number;
}
