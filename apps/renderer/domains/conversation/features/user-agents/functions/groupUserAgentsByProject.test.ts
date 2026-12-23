import { describe, expect, it } from 'vitest';
import type { UserAgentProjectSummary } from '../definitions/userAgentDirectory';
import { groupUserAgentsByProject } from './groupUserAgentsByProject';

const PROJECTS: readonly UserAgentProjectSummary[] = [
  { id: 'p1', name: '新品发布' },
  { id: 'p2', name: '品牌白皮书' },
  { id: 'p3', name: '客户访谈' },
];

const AGENTS = [
  { id: 'this-project', projectIds: ['p1'] },
  { id: 'all-projects', projectIds: [] },
  { id: 'other-project', projectIds: ['p2'] },
  { id: 'multi-project', projectIds: ['p1', 'p2'] },
  { id: 'cross-project', projectIds: ['p2', 'p3'] },
];

function groupIds(grouped: {
  readonly otherProjects: readonly {
    readonly project: UserAgentProjectSummary;
    readonly agents: readonly { readonly id: string }[];
  }[];
}) {
  return grouped.otherProjects.map(group => [
    group.project.id,
    group.agents.map(agent => agent.id),
  ]);
}

describe('groupUserAgentsByProject', () => {
  it('有当前项目时分成 本项目 / 所有项目 / 其他项目', () => {
    const grouped = groupUserAgentsByProject({
      agents: AGENTS,
      currentProjectId: 'p1',
      projects: PROJECTS,
    });
    expect(grouped.thisProject.map(agent => agent.id)).toEqual(['this-project', 'multi-project']);
    expect(grouped.allProjects.map(agent => agent.id)).toEqual(['all-projects']);
    expect(groupIds(grouped)).toEqual([
      ['p2', ['other-project', 'cross-project']],
      ['p3', ['cross-project']],
    ]);
  });

  it('没有当前项目时，所有带项目的都算其他，按项目分组', () => {
    const grouped = groupUserAgentsByProject({
      agents: AGENTS,
      currentProjectId: null,
      projects: PROJECTS,
    });
    expect(grouped.thisProject).toEqual([]);
    expect(grouped.allProjects.map(agent => agent.id)).toEqual(['all-projects']);
    expect(groupIds(grouped)).toEqual([
      ['p1', ['this-project', 'multi-project']],
      ['p2', ['other-project', 'multi-project', 'cross-project']],
      ['p3', ['cross-project']],
    ]);
  });

  it('一个 Agent 属于多个项目时，在每个所属项目分组下都出现', () => {
    const grouped = groupUserAgentsByProject({
      agents: [{ id: 'shared', projectIds: ['p2', 'p3'] }],
      currentProjectId: null,
      projects: PROJECTS,
    });
    expect(groupIds(grouped)).toEqual([
      ['p2', ['shared']],
      ['p3', ['shared']],
    ]);
  });
});
