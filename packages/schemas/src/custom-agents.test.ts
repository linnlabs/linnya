import { describe, expect, it } from 'vitest';
import {
  CustomAgentChangeActorSchema,
  CustomAgentDefinitionSchema,
  CustomAgentSchema,
  CustomAgentShapeSchema,
  CustomAgentVersionSchema,
  type CustomAgentDefinition,
} from './custom-agents';

function definition(overrides: Partial<CustomAgentDefinition> = {}): CustomAgentDefinition {
  return {
    name: 'Researcher',
    description: '研究一个问题',
    systemPrompt: '请认真研究并给出依据。',
    icon: { kind: 'library', id: 'search' },
    color: 'blue',
    skills: { mode: 'all' },
    model: { kind: 'inherit' },
    permissionCap: 'inherit',
    invocable: true,
    canDelegate: false,
    projectIds: [],
    ...overrides,
  };
}

describe('custom agent contract', () => {
  it('接受全部图形类型与严格边界', () => {
    const shapes = [
      { type: 'path', d: 'M0 0L1 1' },
      { type: 'circle', cx: 1, cy: 2, r: 3, filled: true },
      { type: 'ellipse', cx: 1, cy: 2, rx: 3, ry: 4 },
      { type: 'rect', x: 1, y: 2, width: 3, height: 4 },
      { type: 'line', x1: 1, y1: 2, x2: 3, y2: 4 },
      { type: 'polyline', points: '0,0 1,1' },
      { type: 'polygon', points: '0,0 1,1 1,0' },
    ];
    for (const shape of shapes) expect(CustomAgentShapeSchema.parse(shape)).toEqual(shape);
    expect(CustomAgentShapeSchema.safeParse({ type: 'circle', cx: 1, cy: 2, r: 3, filled: false }).success).toBe(false);
    expect(CustomAgentShapeSchema.safeParse({ type: 'circle', cx: 1, cy: 2, r: 3, width: 4 }).success).toBe(false);
    expect(CustomAgentShapeSchema.safeParse({ type: 'path', d: 'M0 0', points: '0,0' }).success).toBe(false);
    expect(CustomAgentShapeSchema.safeParse({ type: 'circle', cx: 1, cy: 2, r: Number.POSITIVE_INFINITY }).success).toBe(false);
    expect(CustomAgentDefinitionSchema.safeParse(definition({ icon: { kind: 'custom', shapes: [] } })).success).toBe(false);
    expect(CustomAgentDefinitionSchema.safeParse(definition({
      icon: { kind: 'custom', shapes: Array.from({ length: 13 }, () => ({ type: 'circle' as const, cx: 0, cy: 0, r: 1 })) },
    })).success).toBe(false);
    expect(CustomAgentDefinitionSchema.parse(definition({
      icon: { kind: 'custom', shapes: Array.from({ length: 12 }, () => ({ type: 'circle' as const, cx: 0, cy: 0, r: 1 })) },
    })).icon.kind).toBe('custom');
  });

  it('名称去首尾空白后 1–40 字且不含控制字符；说明与提示词有上下界', () => {
    expect(CustomAgentDefinitionSchema.parse(definition({ name: '  Named  ' })).name).toBe('Named');
    expect(CustomAgentDefinitionSchema.safeParse(definition({ name: '   ' })).success).toBe(false);
    expect(CustomAgentDefinitionSchema.safeParse(definition({ name: 'a'.repeat(40) })).success).toBe(true);
    expect(CustomAgentDefinitionSchema.safeParse(definition({ name: 'a'.repeat(41) })).success).toBe(false);
    expect(CustomAgentDefinitionSchema.safeParse(definition({ name: 'bad\nname' })).success).toBe(false);
    expect(CustomAgentDefinitionSchema.safeParse(definition({ name: 'bad\tname' })).success).toBe(false);
    expect(CustomAgentDefinitionSchema.safeParse(definition({ description: '' })).success).toBe(false);
    expect(CustomAgentDefinitionSchema.safeParse(definition({ description: 'd'.repeat(200) })).success).toBe(true);
    expect(CustomAgentDefinitionSchema.safeParse(definition({ description: 'd'.repeat(201) })).success).toBe(false);
    expect(CustomAgentDefinitionSchema.safeParse(definition({ systemPrompt: '' })).success).toBe(false);
    expect(CustomAgentDefinitionSchema.safeParse(definition({ systemPrompt: 's'.repeat(40_000) })).success).toBe(true);
    expect(CustomAgentDefinitionSchema.safeParse(definition({ systemPrompt: 's'.repeat(40_001) })).success).toBe(false);
  });

  it('技能、模型、颜色、权限与项目列表严格校验并去重', () => {
    expect(CustomAgentDefinitionSchema.safeParse(definition({ skills: { mode: 'none' } })).success).toBe(true);
    expect(CustomAgentDefinitionSchema.safeParse(definition({ skills: { mode: 'selected', names: ['a', 'b'] } })).success).toBe(true);
    expect(CustomAgentDefinitionSchema.safeParse(definition({ skills: { mode: 'selected', names: [] } })).success).toBe(false);
    expect(CustomAgentDefinitionSchema.safeParse(definition({ skills: { mode: 'selected', names: ['a', 'a'] } })).success).toBe(false);
    expect(CustomAgentDefinitionSchema.safeParse(definition({
      skills: { mode: 'selected', names: Array.from({ length: 51 }, (_, index) => `s${index}`) },
    })).success).toBe(false);
    expect(CustomAgentDefinitionSchema.safeParse(definition({ model: { kind: 'fixed', modelConfigId: 'model-1' } })).success).toBe(true);
    expect(CustomAgentDefinitionSchema.safeParse(definition({ model: { kind: 'fixed' } })).success).toBe(false);
    expect(CustomAgentDefinitionSchema.safeParse(definition({ color: 'red' })).success).toBe(false);
    expect(CustomAgentDefinitionSchema.safeParse(definition({ permissionCap: 'read_only' })).success).toBe(true);
    expect(CustomAgentDefinitionSchema.safeParse(definition({ permissionCap: 'full' })).success).toBe(false);
    expect(CustomAgentDefinitionSchema.safeParse(definition({ invocable: 'yes' })).success).toBe(false);
    expect(CustomAgentDefinitionSchema.safeParse(definition({ projectIds: ['p1', 'p1'] })).success).toBe(false);
    expect(CustomAgentDefinitionSchema.safeParse(definition({
      projectIds: Array.from({ length: 51 }, (_, index) => `p${index}`),
    })).success).toBe(false);
    expect(CustomAgentDefinitionSchema.safeParse({ ...definition(), extra: true }).success).toBe(false);
    expect(CustomAgentDefinitionSchema.safeParse({ ...definition(), color: 'blue', model: { kind: 'inherit', modelConfigId: 'x' } }).success).toBe(false);
  });

  it('持久实体与执行者联合严格匹配类型', () => {
    const base = definition();
    expect(CustomAgentSchema.safeParse({
      id: 'a1', version: 1, definition: base, createdAt: 1, updatedAt: 2, deletedAt: null,
    }).success).toBe(true);
    expect(CustomAgentSchema.safeParse({
      id: 'a1', version: 0, definition: base, createdAt: 1, updatedAt: 2, deletedAt: null,
    }).success).toBe(false);
    expect(CustomAgentSchema.safeParse({
      id: 'a1', version: 1, definition: base, createdAt: 1, updatedAt: 2, deletedAt: null, extra: 1,
    }).success).toBe(false);
    expect(CustomAgentChangeActorSchema.parse({ kind: 'user' })).toEqual({ kind: 'user' });
    expect(CustomAgentChangeActorSchema.parse({
      kind: 'agent', agentId: null, conversationId: 'c', runId: 'r',
    }).agentId).toBeNull();
    expect(CustomAgentChangeActorSchema.parse({ kind: 'external', name: null })).toEqual({ kind: 'external', name: null });
    expect(CustomAgentChangeActorSchema.safeParse({ kind: 'agent', agentId: null, conversationId: 'c' }).success).toBe(false);
    expect(CustomAgentChangeActorSchema.safeParse({ kind: 'external', name: null, runId: 'r' }).success).toBe(false);
    expect(CustomAgentVersionSchema.safeParse({
      agentId: 'a1', version: 2, definition: base, changedBy: { kind: 'user' }, createdAt: 3, restoredFrom: 1,
    }).success).toBe(true);
    expect(CustomAgentVersionSchema.safeParse({
      agentId: 'a1', version: 2, definition: base, changedBy: { kind: 'user' }, createdAt: 3, restoredFrom: null, extra: 1,
    }).success).toBe(false);
  });
});
