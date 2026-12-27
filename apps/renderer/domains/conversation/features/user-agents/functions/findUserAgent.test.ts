import { describe, expect, it } from 'vitest';
import type { CustomAgentIcon } from '@app/schemas/custom-agents';
import type { UserAgentEntry } from '../definitions/userAgentDirectory';

import { findUserAgent } from './findUserAgent';

const ICON: CustomAgentIcon = { kind: 'text', text: '审' };

const AGENTS: readonly UserAgentEntry[] = [
  {
    agentId: 'custom:review-1',
    name: '审稿',
    description: '给文章挑毛病',
    icon: ICON,
    color: { background: 'rose', tone: 'soft', glyph: null },
    projectIds: ['project-1'],
    model: { kind: 'inherit' },
    permissionCap: 'inherit',
  },
  {
    agentId: 'custom:check-2',
    name: '查证',
    description: '核对数字出处',
    icon: { kind: 'text', text: '查' },
    color: { background: 'teal', tone: 'soft', glyph: null },
    projectIds: [],
    model: { kind: 'inherit' },
    permissionCap: 'inherit',
  },
];

describe('findUserAgent', () => {
  it('有运行时编号时按编号查找', () => {
    expect(findUserAgent(AGENTS, { agentId: 'custom:review-1', name: '旧名字' })).toBe(AGENTS[0]);
  });

  it('只有名字时按名字查找', () => {
    expect(findUserAgent(AGENTS, { name: '查证' })).toBe(AGENTS[1]);
  });

  it('已删除（查不到）时按名字返回默认头像和灰色', () => {
    expect(findUserAgent(AGENTS, { name: '旧审稿' })).toEqual({
      agentId: '',
      name: '旧审稿',
      description: '',
      icon: { kind: 'text', text: '旧' },
      color: { background: 'gray', tone: 'soft', glyph: null },
      projectIds: [],
      model: { kind: 'inherit' },
      permissionCap: 'inherit',
    });
    expect(findUserAgent(AGENTS, { agentId: 'custom:deleted', name: '旧审稿' })).toEqual({
      agentId: 'custom:deleted',
      name: '旧审稿',
      description: '',
      icon: { kind: 'text', text: '旧' },
      color: { background: 'gray', tone: 'soft', glyph: null },
      projectIds: [],
      model: { kind: 'inherit' },
      permissionCap: 'inherit',
    });
  });
});
