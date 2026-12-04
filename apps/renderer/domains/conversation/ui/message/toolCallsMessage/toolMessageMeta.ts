import { isRecord } from '../../../utils/typeGuards';

/**
 * 读取 todo_read 的 items 数量（用于 UI 层的“空结果优化”）。
 *
 * 约束：
 * - 这里只做“结构化读取”，不做猜测式修复；解析失败就按 0 处理。
 * - 仅用于 UI 折叠/挂载策略，不影响工具执行语义。
 */
export function readTodoItemCountFromResult(result: unknown): number {
  if (!isRecord(result)) return 0;
  const data = isRecord(result['data']) ? result['data'] : result;
  if (!isRecord(data)) return 0;
  const items = data['items'];
  return Array.isArray(items) ? items.length : 0;
}

/**
 * 读取工具错误诊断文本。
 *
 * 约束：
 * - `tool_output.error` 是执行层提供的正式失败原因，通用错误卡直接展示；
 * - 失败不得伪装进 `data.error`，Renderer 也不兼容该旧形状。
 */
export function readToolErrorDiagnostic(toolResult: unknown): string | undefined {
  if (!isRecord(toolResult)) return undefined;
  const errorValue = toolResult['error'];
  if (typeof errorValue !== 'string') return undefined;
  return errorValue.trim() || undefined;
}

/**
 * 命令行工具（core_cli、plugin_cli）失败时，错误原因里带着 CLI 输出的一行紧凑 JSON 错误信封
 * `{"ok":false,"error":{"code","message"}}`，窄栏里很难读。展示时把这一行换成“错误码: 说明”；
 * 只改界面正文，交给 Agent 的原文仍是完整 JSON（信封里的其他字段只对 Agent 有用）。
 * 不是这种信封的行原样保留。
 */
function readableCliErrorLine(line: string): string {
  const trimmed = line.trim();
  if (!trimmed.startsWith('{')) return line;
  let parsed: unknown;
  try { parsed = JSON.parse(trimmed); } catch { return line; }
  if (!isRecord(parsed) || parsed['ok'] !== false || !isRecord(parsed['error'])) return line;
  const { code, message } = parsed['error'];
  if (typeof code !== 'string' || typeof message !== 'string') return line;
  return `${code}: ${message}`;
}

function readableCliErrorText(text: string): string {
  return text.split('\n').map(readableCliErrorLine).join('\n');
}

/**
 * 投影通用工具错误正文。
 *
 * error 是工具失败的正式原因，observation 是同一事件给 Agent 的补充说明；两者都存在且不重复时才并列展示。
 * fallback 只处理上游确实没有提供任何错误文本的协议缺口，不能覆盖真实错误。
 */
export function projectToolErrorMessage(params: {
  readonly toolResult: unknown;
  readonly observation: string;
  readonly fallback: string;
}): string {
  const rawDiagnostic = readToolErrorDiagnostic(params.toolResult);
  const diagnostic = rawDiagnostic && readableCliErrorText(rawDiagnostic);
  const rawObservation = params.observation.trim() || undefined;
  const observation = rawObservation && readableCliErrorText(rawObservation);
  if (!diagnostic) return observation ?? params.fallback;
  if (!observation || observation === diagnostic || diagnostic.includes(observation)) return diagnostic;
  return `${diagnostic}\n\n${observation}`;
}
