import {
  formatGenerationMessage,
  type GenerationMessageKey,
  type GenerationSharedMessageKey,
} from '../definitions/generationMessages';
import type { GridTranslateFn } from '../definitions/gridMessages';

export type GenerationPromptSegment =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'column'; readonly columnId: string };

const TEMPLATE_PLACEHOLDER_RE = /\{\{(\d+)\}\}/gu;

/**
 * 合并相邻纯文本段并剔除空文本段，保持引用块序列紧凑稳定。
 */
export function normalizePromptSegments(
  segments: readonly GenerationPromptSegment[]
): readonly GenerationPromptSegment[] {
  const out: GenerationPromptSegment[] = [];
  for (const seg of segments) {
    if (seg.kind === 'column') {
      if (seg.columnId) out.push(seg);
      continue;
    }
    if (!seg.text) continue;
    const prev = out[out.length - 1];
    if (prev?.kind === 'text') {
      out[out.length - 1] = { kind: 'text', text: prev.text + seg.text };
    } else {
      out.push(seg);
    }
  }
  return out;
}

/**
 * 把后端持久化的 `{{1}}` 顺序模板解析成按稳定列 ID 标识的段序列，
 * 界面渲染时显示实时列名，列改名不会改变引用目标。
 */
export function parseGenerationTemplateToSegments(
  template: string,
  inputColumnIds: readonly string[]
): readonly GenerationPromptSegment[] {
  if (!template) return [];
  const out: GenerationPromptSegment[] = [];
  let cursor = 0;
  for (const match of template.matchAll(TEMPLATE_PLACEHOLDER_RE)) {
    const start = match.index ?? 0;
    if (start > cursor) {
      out.push({ kind: 'text', text: template.slice(cursor, start) });
    }
    const oneBased = Number(match[1]);
    const columnId =
      Number.isSafeInteger(oneBased) && oneBased >= 1 ? inputColumnIds[oneBased - 1] : undefined;
    if (columnId) {
      out.push({ kind: 'column', columnId });
    } else {
      out.push({ kind: 'text', text: match[0] });
    }
    cursor = start + match[0].length;
  }
  if (cursor < template.length) {
    out.push({ kind: 'text', text: template.slice(cursor) });
  }
  return normalizePromptSegments(out);
}

export function extractReferencedColumnIds(
  segments: readonly GenerationPromptSegment[]
): readonly string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const seg of segments) {
    if (seg.kind === 'column' && !seen.has(seg.columnId)) {
      seen.add(seg.columnId);
      out.push(seg.columnId);
    }
  }
  return out;
}

export function countColumnReferences(
  segments: readonly GenerationPromptSegment[],
  columnId: string
): number {
  let count = 0;
  for (const seg of segments) {
    if (seg.kind === 'column' && seg.columnId === columnId) count += 1;
  }
  return count;
}

/**
 * 在段尾追加一个列引用块（若末尾有非空白字符则补一个空格，便于继续输入指令）。
 */
export function appendColumnSegment(
  segments: readonly GenerationPromptSegment[],
  columnId: string
): readonly GenerationPromptSegment[] {
  if (!columnId) return segments;
  const next = [...segments];
  const last = next[next.length - 1];
  if (last?.kind === 'text' && last.text.length > 0 && !/\s$/u.test(last.text)) {
    next.push({ kind: 'text', text: ' ' });
  } else if (last?.kind === 'column') {
    next.push({ kind: 'text', text: ' ' });
  }
  next.push({ kind: 'column', columnId });
  return normalizePromptSegments(next);
}

/**
 * 取消勾选某依据列时移除提示词中对应的全部引用块，保持勾选集合与提示词一致。
 */
export function removeColumnSegments(
  segments: readonly GenerationPromptSegment[],
  columnId: string
): readonly GenerationPromptSegment[] {
  const filtered = segments.filter(seg => seg.kind !== 'column' || seg.columnId !== columnId);
  return normalizePromptSegments(filtered);
}

/**
 * 打开已保存的设置时还原依据列和提示词段。
 * 规则收紧前保存的设置可能选了现在不允许作依据的列（如复选框）：后端组装提示词时已跳过这些列，
 * 这里也不再显示为已选、并从提示词里拿掉对应引用块，用户保存一次设置就和实际发送的内容一致。
 */
export function restorePromptDraft(
  settings: { readonly template: string; readonly inputColumnIds: readonly string[] },
  isAllowedInput: (columnId: string) => boolean
): { readonly inputColumnIds: readonly string[]; readonly segments: readonly GenerationPromptSegment[] } {
  let segments = parseGenerationTemplateToSegments(settings.template, settings.inputColumnIds);
  for (const id of settings.inputColumnIds) {
    if (!isAllowedInput(id)) segments = removeColumnSegments(segments, id);
  }
  return { inputColumnIds: settings.inputColumnIds.filter(isAllowedInput), segments };
}

export function hasPromptSegmentsContent(segments: readonly GenerationPromptSegment[]): boolean {
  return segments.some(seg => seg.kind === 'column' || seg.text.trim().length > 0);
}

/**
 * 将带列 ID 的段序列与已选依据列序列化为后端稳定合同 `{ template, inputColumnIds }`：
 * 底层仍保存 `{{1}}`..`{{N}}` 与有序 `inputColumnIds`，用户全程无需记忆编号。
 */
export function serializePromptSegmentsToSettings(
  segments: readonly GenerationPromptSegment[],
  selectedInputColumnIds: readonly string[]
): {
  readonly template: string;
  readonly inputColumnIds: readonly string[];
} {
  const orderedIds: string[] = [];
  const seen = new Set<string>();
  for (const id of selectedInputColumnIds) {
    if (id && !seen.has(id)) {
      seen.add(id);
      orderedIds.push(id);
    }
  }
  for (const seg of segments) {
    if (seg.kind === 'column' && seg.columnId && !seen.has(seg.columnId)) {
      seen.add(seg.columnId);
      orderedIds.push(seg.columnId);
    }
  }
  const indexById = new Map(orderedIds.map((id, idx) => [id, idx + 1]));
  const parts: string[] = [];
  for (const seg of segments) {
    if (seg.kind === 'text') {
      parts.push(seg.text);
    } else {
      const idx = indexById.get(seg.columnId);
      if (idx !== undefined) {
        parts.push(`{{${idx}}}`);
      }
    }
  }
  return {
    template: parts.join('').trim(),
    inputColumnIds: orderedIds,
  };
}

const KNOWN_FAILURE_CODE_KEYS: Readonly<
  Record<string, GenerationMessageKey | GenerationSharedMessageKey>
> = {
  'text_generation.model_not_configured': 'base.grid.generation.failureModelNotConfiguredText',
  'image_generation.model_not_configured': 'base.grid.generation.failureModelNotConfiguredImage',
  image_shape_mismatch: 'base.grid.generation.failureImageShapeMismatch',
  cancelled: 'base.grid.generation.failureCancelled',
  network: 'base.grid.generation.failureNetwork',
  provider_rejected: 'base.grid.generation.failureProviderRejected',
  invalid_response: 'base.grid.generation.failureInvalidResponse',
  writeback_failed: 'base.grid.generation.failureWritebackFailed',
  invalid_request: 'base.grid.generation.failureInvalidRequest',
  similar_name: 'base.grid.generation.validationSimilarName',
  user_interface_required: 'base.grid.generation.failureUserInterfaceRequired',
};

// 匹配机器错误代码（如 provider_rejected、rate_limit.exceeded、E_TIMEOUT），避免直接裸露给用户。
const MACHINE_CODE_RE = /^[a-z0-9]+(?:[._-][a-z0-9]+)*$/iu;

export interface FormattedGenerationFailure {
  readonly text: string;
  readonly tooltip: string;
  readonly rawCode: string | null;
}

/**
 * 将后端返回的失败原因转换为人类可读文案：
 * 1. 后端直接给了可读 `message` 时优先使用 `message`；
 * 2. 只有代码时按已知失败代码映射成明确中文/本地化文案；
 * 3. 未知机器代码统一显示「生成失败」，并在悬停提示里附上原始代码。
 */
export function formatGenerationFailureReason(
  input:
    | string
    | { readonly code?: string | null; readonly message?: string | null }
    | null
    | undefined,
  translate: GridTranslateFn
): FormattedGenerationFailure | null {
  if (!input) return null;
  const rawMessage = typeof input === 'string' ? null : (input.message?.trim() ?? null);
  const rawCode = typeof input === 'string' ? input.trim() : (input.code?.trim() ?? null);

  if (rawMessage && !MACHINE_CODE_RE.test(rawMessage)) {
    const tooltip =
      rawCode && rawCode !== rawMessage
        ? `${rawMessage} · ${formatGenerationMessage(translate, 'base.grid.generation.failureUnknownTooltip', { code: rawCode })}`
        : rawMessage;
    return { text: rawMessage, tooltip, rawCode: rawCode || null };
  }

  const candidate = rawCode || rawMessage || '';
  if (!candidate) return null;

  const knownKey = KNOWN_FAILURE_CODE_KEYS[candidate];
  if (knownKey) {
    const text = formatGenerationMessage(translate, knownKey);
    const codeHint = formatGenerationMessage(
      translate,
      'base.grid.generation.failureUnknownTooltip',
      {
        code: candidate,
      }
    );
    // 服务商的拒绝说明可能带账户信息，Host 只把脱敏后的原话写进诊断日志，界面只给错误码。
    // 不指明去哪看，用户只看到“拒绝了”无从排查，所以在提示末尾指向诊断日志。
    const logHint =
      candidate === 'provider_rejected'
        ? ` · ${formatGenerationMessage(translate, 'base.grid.generation.failureSeeDiagnosticLog')}`
        : '';
    return { text, tooltip: `${text} · ${codeHint}${logHint}`, rawCode: candidate };
  }

  if (MACHINE_CODE_RE.test(candidate)) {
    const text = formatGenerationMessage(translate, 'base.grid.generation.cellFailed');
    const tooltip = formatGenerationMessage(
      translate,
      'base.grid.generation.failureUnknownTooltip',
      {
        code: candidate,
      }
    );
    return { text, tooltip, rawCode: candidate };
  }

  // 非机器代码的后端自然语言说明（例如模型未配置原话）直接原样展示。
  return { text: candidate, tooltip: candidate, rawCode: null };
}
