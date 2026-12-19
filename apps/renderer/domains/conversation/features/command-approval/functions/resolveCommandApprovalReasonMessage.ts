import type { CommandApprovalReason } from '@app/schemas/commands';
import type { ConversationMessageKey } from '../../../definitions/conversationMessages';

type ReasonCode =
  | Exclude<CommandApprovalReason['type'], 'fixed_risk_rule'>
  | Extract<CommandApprovalReason, { type: 'fixed_risk_rule' }>['category'];

const MESSAGE_BY_CODE: Readonly<Record<ReasonCode, ConversationMessageKey>> = {
  permission_elevation: 'conversation.commandApproval.reason.permissionElevation',
  sensitive_path_access: 'conversation.commandApproval.reason.sensitivePathAccess',
  delete: 'conversation.commandApproval.reason.delete',
  move_overwrite_rename: 'conversation.commandApproval.reason.moveOverwriteRename',
  external_upload: 'conversation.commandApproval.reason.externalUpload',
  download_and_execute: 'conversation.commandApproval.reason.downloadAndExecute',
  persistent_automation: 'conversation.commandApproval.reason.persistentAutomation',
  system_or_disk_impact: 'conversation.commandApproval.reason.systemOrDiskImpact',
};

function isReasonCode(code: string): code is ReasonCode {
  return code in MESSAGE_BY_CODE;
}

export function resolveCommandApprovalReasonMessage(reason: CommandApprovalReason): ConversationMessageKey {
  return MESSAGE_BY_CODE[reason.type === 'fixed_risk_rule' ? reason.category : reason.type];
}

/** 只拿到理由代码的地方（例如跨项目工作台）用同一套说法；不认识的代码返回 null。 */
export function findCommandApprovalReasonMessage(code: string): ConversationMessageKey | null {
  return isReasonCode(code) ? MESSAGE_BY_CODE[code] : null;
}
