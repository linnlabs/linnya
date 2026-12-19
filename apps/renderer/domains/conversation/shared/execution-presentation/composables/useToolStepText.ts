import type { ToolStatusFacts } from '../definitions/runStatus';
import { resolveRunStatusText } from '../functions/resolveRunStatus';
import { useRunStatusLabelText } from './useRunStatusLabelText';

/**
 * 只知道“哪个工具正在跑”时的说法，与对话底部状态行同一套文字（正在阅读、正在查找……）。
 * 工作台列出别的对话在做什么时没有消息可读，所以单独给这个入口；传 null 表示没有进行中的工具。
 */
export function useToolStepText(
  resolveToolStatus: (toolName: string) => ToolStatusFacts | null,
): (toolName: string | null) => string {
  const readLabel = useRunStatusLabelText();
  return toolName => {
    if (toolName === null) return readLabel(resolveRunStatusText({ kind: 'working' }).label);
    const facts = resolveToolStatus(toolName);
    return readLabel(resolveRunStatusText(facts?.runStatus
      ? { kind: 'tool_owned', text: facts.runStatus.text }
      : { kind: 'tool', activity: facts?.activity }).label);
  };
}
