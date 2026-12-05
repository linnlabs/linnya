import type { CanvasCommand } from '../../../../shared/changeset/definitions/canvasCommands';

/**
 * 同一批里新卡用 near 挂在某张卡旁边、又用带标签的连线连到那张卡时，记下“新卡 ref → 标签”：
 * 放卡时按标签宽度留出空隙，否则 32 的默认空隙里标签会盖住箭头。
 * 只认本批写明的这一对卡，不替之后可能补的连线预留。
 */
export function readCanvasPlacementLabels(
  operations: readonly CanvasCommand[]
): ReadonlyMap<string, string> {
  const nearOf = new Map<string, string>();
  for (const command of operations)
    if (command.op !== 'connect' && 'near' in command && command.ref && command.near)
      nearOf.set(command.ref, command.near);
  const labels = new Map<string, string>();
  for (const command of operations) {
    if (command.op !== 'connect' || !command.label.trim()) continue;
    const { from, to, label } = command;
    if (typeof from !== 'string' || typeof to !== 'string') continue;
    if (nearOf.get(to) === from && !labels.has(to)) labels.set(to, label);
    if (nearOf.get(from) === to && !labels.has(from)) labels.set(from, label);
  }
  return labels;
}
