import type { ToolLocalizedTextDescriptor, ToolUiConfig } from '../../tools/types';
import { projectToolCompactStep } from '../../../ports/toolCompactStepProjectionPort';

/**
 * 被取消的调用用什么标题。
 *
 * 普通卡片的错误标题是中性的（由外壳补“执行失败”），可以直接用。单行工具和保留专用内容的卡片，
 * 错误标题由工具自己写成“……失败”，用在取消上就错了；这类改取紧凑步骤的开始标题，它只说在做什么。
 */
export function resolveCancelledToolTitle(params: {
  readonly toolName: string;
  readonly toolCallId: string;
  readonly args: unknown;
  readonly registryTitle: string | null;
  readonly layout: ToolUiConfig['layout'];
  readonly resolveText: (descriptor: ToolLocalizedTextDescriptor) => string;
}): string {
  const titleStatesFailure = params.layout?.inlineError === true
    || params.layout?.retainPresentationOnError === true;
  if (params.registryTitle && !titleStatesFailure) return params.registryTitle;
  const step = projectToolCompactStep({
    sourceToolName: params.toolName,
    toolCallId: params.toolCallId,
    args: params.args,
    // 没有结果的调用只有“开始”这一段生命周期可读。
    result: undefined,
    status: 'loading',
    phase: 'start',
  });
  return step ? params.resolveText(step.title) : params.toolName;
}
