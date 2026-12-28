import { describe, expect, it } from 'vitest';
import { countScheduledTasksUsingAgent } from './countScheduledTasksUsingAgent';

describe('countScheduledTasksUsingAgent', () => {
  it('只计使用该用户 Agent 且尚未结束的定时任务', () => {
    const tasks = [
      { agent: 'custom:review', state: 'scheduled' as const },
      { agent: 'custom:review', state: 'paused_agent_deleted' as const },
      { agent: 'custom:review', state: 'paused' as const },
      { agent: 'custom:review', state: 'finished' as const },
      { agent: 'custom:other', state: 'scheduled' as const },
      { agent: 'default', state: 'scheduled' as const },
      { agent: 'research', state: 'running' as const },
    ];

    expect(countScheduledTasksUsingAgent(tasks, 'review')).toBe(3);
    expect(countScheduledTasksUsingAgent(tasks, 'other')).toBe(1);
    expect(countScheduledTasksUsingAgent(tasks, 'unused')).toBe(0);
  });
});
