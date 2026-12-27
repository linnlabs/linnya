import { describe, expect, it } from 'vitest';
import { countAgentsOnlyInProject } from './countAgentsOnlyInProject';

describe('countAgentsOnlyInProject', () => {
  it('只数仅属于该项目的 Agent，同时属于别的项目或不属于任何项目都不算', () => {
    const agents = [
      { projectIds: ['p1'] },
      { projectIds: ['p1', 'p2'] },
      { projectIds: [] },
      { projectIds: ['p2'] },
      { projectIds: ['p2'] },
    ];
    expect(countAgentsOnlyInProject(agents, 'p1')).toBe(1);
    expect(countAgentsOnlyInProject(agents, 'p2')).toBe(2);
    expect(countAgentsOnlyInProject(agents, 'p3')).toBe(0);
  });
});
