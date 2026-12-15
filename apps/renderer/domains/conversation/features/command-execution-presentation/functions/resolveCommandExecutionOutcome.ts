import type {
  CommandExecutionOutcome,
  CommandExecutionPresentationData,
} from '../definitions/commandExecutionPresentation';

/** 标题、状态文字和状态色都从同一个结局派生，避免一处写“已取消”、另一处仍按成功展示。 */
export function resolveCommandExecutionOutcome(
  data: CommandExecutionPresentationData
): CommandExecutionOutcome {
  const terminal = data.terminal;
  if (data.state !== 'completed' || !terminal || terminal.outcome === 'exited') return data.state;
  if (terminal.outcome === 'runtime_failure') return 'failed';
  if (terminal.reason === 'cancelled') return 'cancelled';
  return terminal.reason === 'timed_out' ? 'timed_out' : 'stopped';
}
