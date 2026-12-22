import { TOOL_RUN_CANCELLED_ERROR_CODE } from '@app/schemas';
import { graph } from '@linnlabs/linnkit/runtime-kernel';
import type { RuntimeEvent } from '@linnlabs/linnkit/contracts';
import { isRecord } from '@linnya/foundation';

/**
 * 给“运行被停止而结算”的工具结果补上稳定错误码。
 *
 * Linnkit 结算被中止的调用时只写一句英文说明，状态与真正的失败相同，“取消”这个事实到这里就丢了。
 * Host 是唯一同时拿着停止信号和事件的地方，所以在事件进入持久化与 SSE 之前补上，实时与重读因此一致；
 * 显示层不得再从英文说明或运行状态猜。Linnkit 自己给出错误码后，这条规则可以删除。
 *
 * - 停止之前已经结算的失败先于信号发布，不受影响；工具自己给出错误码的失败也保留原码。
 * - 暂停同样会中止信号，但那是可恢复的中断，不是取消。
 */
export function markToolOutputCancelledByRun(event: RuntimeEvent, signal: AbortSignal): RuntimeEvent {
  if (!signal.aborted || graph.isRunPauseSignal(signal)) return event;
  if (event.type === 'tool_output' && event.status === 'error' && event.error_code === undefined) {
    return { ...event, error_code: TOOL_RUN_CANCELLED_ERROR_CODE };
  }
  // 子运行的工具结果以过程事件交给父运行；Linnkit 的过程事件没有错误码字段，放进它的结构化结果里。
  if (
    event.type === 'subrun_trace'
    && event.kind === 'tool_output'
    && event.status === 'error'
    && isRecord(event.output)
    && event.output['error_code'] === undefined
  ) {
    return { ...event, output: { ...event.output, error_code: TOOL_RUN_CANCELLED_ERROR_CODE } };
  }
  return event;
}
