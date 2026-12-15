import type { SemanticRecordWriteFailure } from '@plugin/backend/semanticRecords';

/**
 * 宿主的写入失败只给种类和身份；回执的 message 要写清原因和下一步，
 * 调用方（多半是 Agent）不必再猜“revision_conflict”该怎么处理。结构化字段仍原样放在 failure 里。
 */
export function writeFailureMessage(failure: SemanticRecordWriteFailure): string {
  switch (failure.kind) {
    case 'unique_conflict':
      return `字段 ${failure.fieldId} 的值已由记录 ${failure.conflictId} 使用。`;
    case 'revision_conflict':
      return `记录 ${failure.id} 已更改，当前版本为 ${failure.currentRevision}。请重新读取并核对内容后使用当前版本写入。`;
    case 'claimed_by_other':
      return `行 ${failure.id} 已由其他对话领取，不可修改（当前版本 ${failure.currentRevision}）。`;
    case 'not_claimed':
      return `行 ${failure.id} 未由当前对话领取，不可按领取权限写入（当前版本 ${failure.currentRevision}）。`;
    case 'claim_revoked':
      return `行 ${failure.id} 的领取已结束，不可继续按领取权限写入（当前版本 ${failure.currentRevision}）。`;
    case 'user_interface_required':
      return '此操作仅限用户在界面中执行。';
    case 'caller_unavailable':
      return '无法确认调用方身份，未写入数据。';
    case 'assertion_failed':
      return `写入前的第 ${failure.assertionIndex + 1} 项校验失败（实际为 ${failure.actual ?? '空'}），整批未写入。`;
    case 'idempotency_conflict':
      return '此幂等键已用于其他请求，请更换幂等键。';
    case 'invalid_batch_size':
      return '本批次的操作数量超出允许范围。';
    case 'record_unavailable':
      return `行 ${failure.id} 不在本表中，可能已删除。请重新读取。`;
    case 'container_unavailable':
      return '表格已不可用（可能已删除或不在当前项目）。';
    case 'target_unavailable':
      return `字段 ${failure.fieldId} 关联的目标已不可用。`;
    case 'invalid_cell':
      return `字段 ${failure.fieldId} 的值不符合此列的类型或设置。`;
    case 'readonly_system_field':
      return `字段 ${failure.fieldId} 为系统字段，不可写入。`;
    case 'source_too_large':
      return `字段 ${failure.fieldId} 的来源内容过大。`;
    case 'invalid_position':
      return '行位置无效，请重新读取行序后再移动。';
  }
}
