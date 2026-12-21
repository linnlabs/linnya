import type { BackendPluginCliAccessPlan } from '@linnya/plugin-host-contract/backend';
import type { DecisionsCommand } from './parseDecisionsCommand';
import type { DecisionReference } from './decisionReferences';

const NO_ACCESS: BackendPluginCliAccessPlan = {
  internalDataAccess: 'none', conversationFiles: 'none', externalFiles: 'denied',
  network: 'denied', guiControl: 'denied', localIpcControl: 'denied',
};

export type PreparedDecision = Exclude<DecisionsCommand, { kind: 'create' }>
  | (Extract<DecisionsCommand, { kind: 'create' }> & { body: string; references: DecisionReference[] });

/**
 * 提交、撤回和转交申报 `conversationDecisions`：只往人面前放一件事，只读档也允许；
 * 带材料时另按原件申报读取权限，决策卡不能成为绕过读取限制的通道。
 * 主控答复会改变另一段对话接下来做什么，按写入申报，只读档不能用。
 */
export function decisionsAccess(command: PreparedDecision): BackendPluginCliAccessPlan {
  switch (command.kind) {
    case 'list':
    case 'show': return { ...NO_ACCESS, internalDataAccess: 'required' };
    case 'answer': return { ...NO_ACCESS, internalDataAccess: 'write' };
    case 'withdraw': return { ...NO_ACCESS, conversationDecisions: 'write' };
    // 转交会读取另一段对话的提案，并在回执里显示标题。
    case 'forward': return { ...NO_ACCESS, conversationDecisions: 'write', internalDataAccess: 'required' };
    case 'create': return {
      ...NO_ACCESS,
      conversationDecisions: 'write',
      internalDataAccess: command.references.some(material => material.kind === 'document') ? 'required' : 'none',
      externalFiles: command.references.some(material => material.kind === 'file' && material.href.startsWith('file:')) ? 'read' : 'denied',
      conversationFiles: 'file' in command.source || command.references.some(material =>
        material.kind === 'image' || (material.kind === 'file' && !material.href.startsWith('file:'))) ? 'read' : 'none',
    };
  }
}
