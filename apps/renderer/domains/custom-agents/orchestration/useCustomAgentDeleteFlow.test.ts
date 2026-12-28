import { describe, expect, it, vi } from 'vitest';
import type { CustomAgent } from '@app/schemas/custom-agents';
import { CUSTOM_AGENT_MESSAGE_FALLBACKS } from '../definitions/customAgentMessageCatalog';
import type { CustomAgentMessageResolver } from '../definitions/customAgentMessages';
import { useCustomAgentDeleteFlow } from './useCustomAgentDeleteFlow';

const message: CustomAgentMessageResolver = (key, params) => {
  let template: string = CUSTOM_AGENT_MESSAGE_FALLBACKS[key];
  if (params) {
    for (const [name, value] of Object.entries(params)) {
      template = template.split(`{${name}}`).join(String(value));
    }
  }
  return template;
};

const restoredAgent: CustomAgent = {
  id: 'agent-1',
  version: 2,
  definition: {
    name: '审稿',
    description: '检查文稿',
    systemPrompt: '你是编辑。',
    icon: { kind: 'text', text: '审' },
    color: { background: 'rose', tone: 'soft', glyph: null },
    skills: { mode: 'all' },
    model: { kind: 'inherit' },
    permissionCap: 'inherit',
    invocable: true,
    canDelegate: false,
    projectIds: [],
  },
  createdAt: 1000,
  updatedAt: 2000,
  deletedAt: null,
};

describe('useCustomAgentDeleteFlow', () => {
  it('确认删除后弹出撤销提示，点击撤销恢复 Agent 并隐藏提示', async () => {
    const deleteFn = vi.fn(async () => ({ status: 'ok' as const, agent: restoredAgent }));
    const restoreFn = vi.fn(async () => ({ status: 'ok' as const, agent: restoredAgent }));
    let undoHandler: (() => void) | undefined;
    const showNotice = vi.fn((_text, _type, options?: { readonly action?: { readonly onClick: () => void } }) => {
      undoHandler = options?.action?.onClick;
      return 42;
    });
    const hideNotice = vi.fn();
    const onDeleted = vi.fn();
    const onRestored = vi.fn();
    const refreshList = vi.fn();

    const flow = useCustomAgentDeleteFlow({
      client: { delete: deleteFn, restoreDeleted: restoreFn },
      message,
      showNotice,
      hideNotice,
      onDeleted,
      onRestored,
      refreshList,
    });

    flow.requestDelete({ id: 'agent-1', name: '审稿' });
    expect(flow.deleteTarget.value).toEqual({ id: 'agent-1', name: '审稿' });

    await flow.confirmDelete();
    expect(flow.deleteTarget.value).toBeNull();
    expect(deleteFn).toHaveBeenCalledWith({ id: 'agent-1' });
    expect(onDeleted).toHaveBeenCalledWith('agent-1');
    expect(showNotice).toHaveBeenCalledWith(
      '已删除“审稿”',
      'info',
      expect.objectContaining({ action: expect.objectContaining({ label: '撤销' }) }),
    );

    expect(undoHandler).toBeDefined();
    undoHandler?.();
    await Promise.resolve();
    await Promise.resolve();

    expect(hideNotice).toHaveBeenCalledWith(42);
    expect(restoreFn).toHaveBeenCalledWith({ id: 'agent-1' });
    expect(onRestored).toHaveBeenCalledWith(restoredAgent);
  });

  it('撤销遇到重名时提示名称已被占用', async () => {
    let undoHandler: (() => void) | undefined;
    const showNotice = vi.fn((_text, _type, options?: { readonly action?: { readonly onClick: () => void } }) => {
      if (options?.action) undoHandler = options.action.onClick;
      return 7;
    });
    const flow = useCustomAgentDeleteFlow({
      client: {
        delete: vi.fn(async () => ({ status: 'ok' as const, agent: restoredAgent })),
        restoreDeleted: vi.fn(async () => ({ status: 'failed' as const, code: 'name_conflict' as const, name: '审稿' })),
      },
      message,
      showNotice,
      hideNotice: vi.fn(),
      onDeleted: vi.fn(),
      onRestored: vi.fn(),
      refreshList: vi.fn(),
    });

    flow.requestDelete({ id: 'agent-1', name: '审稿' });
    await flow.confirmDelete();
    undoHandler?.();
    await Promise.resolve();
    await Promise.resolve();

    expect(showNotice).toHaveBeenLastCalledWith('无法撤销：名称“审稿”已被占用。', 'error');
  });
});
