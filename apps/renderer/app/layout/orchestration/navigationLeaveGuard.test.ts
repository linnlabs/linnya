// @vitest-environment jsdom

import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  confirmNavigationCanLeave,
  registerNavigationLeaveGuard,
  resetNavigationLeaveGuardsForTest,
} from '@/shared/ports/navigationLeaveGuardPort';
import { useLayoutStore } from '../store/layoutStore';
import { createWorkspaceNavigation } from './workspaceNavigation';

describe('navigationLeaveGuardPort 与布局导航离开拦截', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    resetNavigationLeaveGuardsForTest();
  });

  it('登记的拦截器按后进先出执行，解除后不再拦截', async () => {
    const order: string[] = [];
    const unregisterFirst = registerNavigationLeaveGuard(() => {
      order.push('first');
      return true;
    });
    const unregisterSecond = registerNavigationLeaveGuard(() => {
      order.push('second');
      return false;
    });

    expect(await confirmNavigationCanLeave()).toBe(false);
    expect(order).toEqual(['second']);

    // 解除第二个拦截器后，只剩第一个并允许离开；重复解除幂等。
    unregisterSecond();
    unregisterSecond();
    order.length = 0;
    expect(await confirmNavigationCanLeave()).toBe(true);
    expect(order).toEqual(['first']);

    unregisterFirst();
    order.length = 0;
    expect(await confirmNavigationCanLeave()).toBe(true);
    expect(order).toEqual([]);
  });

  it('上一次确认尚未作答时，重复离开请求直接拒绝，不叠出第二个确认框', async () => {
    let resolvePrompt!: (allowed: boolean) => void;
    const guard = vi.fn(() => new Promise<boolean>((resolve) => {
      resolvePrompt = resolve;
    }));
    const unregister = registerNavigationLeaveGuard(guard);
    try {
      const first = confirmNavigationCanLeave();
      const second = confirmNavigationCanLeave();

      expect(await second).toBe(false);
      expect(guard).toHaveBeenCalledTimes(1);

      resolvePrompt(true);
      expect(await first).toBe(true);
    } finally {
      unregister();
    }
  });

  it('拦截返回、切场景与重进 Agent 页；用户放弃或解除拦截后正常跳转', async () => {
    const navigation = createWorkspaceNavigation();
    const layout = useLayoutStore();

    expect(await navigation.openCustomAgents({ projectId: 'project-1', agentId: 'agent-1' })).toBe(true);
    expect(layout.state.scene).toEqual({
      kind: 'custom-agents', projectId: 'project-1', agentId: 'agent-1', visit: 0,
    });

    let allowLeave = false;
    const guard = vi.fn(() => allowLeave);
    const unregister = registerNavigationLeaveGuard(guard);

    // 拒绝离开时，切去插件页、再次点击 Agent、返回工作区全部被拦截，场景和 visit 都不变。
    expect(await navigation.openPluginStore()).toBe(false);
    expect(await navigation.openCustomAgents({ projectId: null })).toBe(false);
    expect(await navigation.returnToWorkspace()).toBe(false);
    expect(layout.state.scene).toEqual({
      kind: 'custom-agents', projectId: 'project-1', agentId: 'agent-1', visit: 0,
    });
    expect(guard).toHaveBeenCalledTimes(3);

    // 用户同意放弃修改后，正常跳转。
    allowLeave = true;
    expect(await navigation.openPluginStore()).toBe(true);
    expect(layout.state.scene).toEqual({ kind: 'plugin-store' });

    // 解除登记后不再询问拦截器。
    unregister();
    allowLeave = false;
    expect(await navigation.openCustomAgents({ projectId: null })).toBe(true);
    expect(layout.state.scene).toEqual({ kind: 'custom-agents', projectId: null, agentId: null, visit: 0 });
    expect(guard).toHaveBeenCalledTimes(4);
  });
});
