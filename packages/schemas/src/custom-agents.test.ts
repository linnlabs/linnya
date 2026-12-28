import { describe, expect, it } from 'vitest';
import {
  CUSTOM_AGENT_MAX_SELECTED_SKILLS,
  CustomAgentChangeActorSchema,
  CustomAgentDefinitionSchema,
  CustomAgentSchema,
  CustomAgentVersionSchema,
  defaultCustomAgentColor,
  defaultCustomAgentIcon,
  type CustomAgentDefinition,
} from './custom-agents';

function definition(overrides: Partial<CustomAgentDefinition> = {}): CustomAgentDefinition {
  return {
    name: 'Researcher',
    description: '研究一个问题',
    systemPrompt: '请认真研究并给出依据。',
    icon: { kind: 'builtin', id: 'briefcase' },
    color: { background: 'blue', tone: 'soft', glyph: null },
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
  it('图标是内置图标、手绘人物或一两个字，表情按一个字算；人物的背景是浅色或没有', () => {
    const accepts = (icon: unknown) => CustomAgentDefinitionSchema.safeParse({ ...definition(), icon }).success;
    expect(accepts({ kind: 'custom', iconId: 'icon-1' })).toBe(false);
    expect(accepts({ kind: 'portrait', id: 'zhouyou', background: null })).toBe(true);
    expect(accepts({ kind: 'portrait', id: 'zhouyou', background: 'teal' })).toBe(true);
    expect(accepts({ kind: 'portrait', id: 'zhouyou', background: 'teal-solid' })).toBe(false);
    expect(accepts({ kind: 'text', text: '审稿' })).toBe(true);
    expect(accepts({ kind: 'text', text: '👨‍👩‍👧审' })).toBe(true);
    expect(accepts({ kind: 'text', text: '审稿员' })).toBe(false);
    expect(accepts({ kind: 'text', text: '  ' })).toBe(false);
  });

  it('名称去首尾空白后 1–40 字且不含控制字符；说明与提示词有上下界', () => {
    expect(CustomAgentDefinitionSchema.parse(definition({ name: '  Named  ' })).name).toBe('Named');
    expect(CustomAgentDefinitionSchema.safeParse({ ...definition(), name: '   ' }).success).toBe(false);
    expect(CustomAgentDefinitionSchema.safeParse(definition({ name: 'a'.repeat(40) })).success).toBe(true);
    expect(CustomAgentDefinitionSchema.safeParse({ ...definition(), name: 'a'.repeat(41) }).success).toBe(false);
    expect(CustomAgentDefinitionSchema.safeParse({ ...definition(), name: 'bad\nname' }).success).toBe(false);
    expect(CustomAgentDefinitionSchema.safeParse({ ...definition(), name: 'bad\tname' }).success).toBe(false);
    expect(CustomAgentDefinitionSchema.safeParse({ ...definition(), description: '' }).success).toBe(false);
    expect(CustomAgentDefinitionSchema.safeParse(definition({ description: 'd'.repeat(200) })).success).toBe(true);
    expect(CustomAgentDefinitionSchema.safeParse({ ...definition(), description: 'd'.repeat(201) }).success).toBe(false);
    expect(CustomAgentDefinitionSchema.safeParse({ ...definition(), systemPrompt: '' }).success).toBe(false);
    expect(CustomAgentDefinitionSchema.safeParse(definition({ systemPrompt: 's'.repeat(40_000) })).success).toBe(true);
    expect(CustomAgentDefinitionSchema.safeParse({ ...definition(), systemPrompt: 's'.repeat(40_001) }).success).toBe(false);
  });

  it('技能、模型、颜色、权限与项目列表严格校验并去重', () => {
    expect(CustomAgentDefinitionSchema.safeParse(definition({ skills: { mode: 'none' } })).success).toBe(true);
    expect(CustomAgentDefinitionSchema.safeParse(definition({ skills: { mode: 'selected', names: ['a', 'b'] } })).success).toBe(true);
    expect(CustomAgentDefinitionSchema.safeParse({ ...definition(), skills: { mode: 'selected', names: [] } }).success).toBe(false);
    expect(CustomAgentDefinitionSchema.safeParse({ ...definition(), skills: { mode: 'selected', names: ['a', 'a'] } }).success).toBe(false);
    expect(CustomAgentDefinitionSchema.safeParse(definition({
      skills: { mode: 'selected', names: Array.from({ length: CUSTOM_AGENT_MAX_SELECTED_SKILLS + 1 }, (_, index) => `s${index}`) },
    })).success).toBe(false);
    expect(CustomAgentDefinitionSchema.safeParse(definition({ model: { kind: 'fixed', modelConfigId: 'model-1' } })).success).toBe(true);
    expect(CustomAgentDefinitionSchema.safeParse({ ...definition(), model: { kind: 'fixed' } }).success).toBe(false);
    expect(CustomAgentDefinitionSchema.safeParse({ ...definition(), color: { background: 'red', tone: 'soft', glyph: null } }).success).toBe(false);
    expect(CustomAgentDefinitionSchema.safeParse(definition({ color: { background: 'teal', tone: 'solid', glyph: 'rose' } })).success).toBe(true);
    expect(CustomAgentDefinitionSchema.safeParse(definition({ color: { background: 'teal', tone: 'solid', glyph: null } })).success).toBe(true);
    expect(CustomAgentDefinitionSchema.safeParse({ ...definition(), color: { background: 'teal', tone: 'medium', glyph: null } }).success).toBe(false);
    expect(CustomAgentDefinitionSchema.safeParse({ ...definition(), color: { background: 'teal', tone: 'soft', glyph: 'red' } }).success).toBe(false);
    expect(CustomAgentDefinitionSchema.safeParse({ ...definition(), color: { background: 'teal', tone: 'soft', glyph: null, extra: true } }).success).toBe(false);
    expect(CustomAgentDefinitionSchema.safeParse({ ...definition(), color: 'blue' }).success).toBe(false);
    expect(CustomAgentDefinitionSchema.safeParse(definition({ permissionCap: 'read_only' })).success).toBe(true);
    expect(CustomAgentDefinitionSchema.safeParse({ ...definition(), permissionCap: 'full' }).success).toBe(false);
    expect(CustomAgentDefinitionSchema.safeParse({ ...definition(), invocable: 'yes' }).success).toBe(false);
    expect(CustomAgentDefinitionSchema.safeParse({ ...definition(), projectIds: ['p1', 'p1'] }).success).toBe(false);
    expect(CustomAgentDefinitionSchema.safeParse(definition({
      projectIds: Array.from({ length: 51 }, (_, index) => `p${index}`),
    })).success).toBe(false);
    expect(CustomAgentDefinitionSchema.safeParse({ ...definition(), extra: true }).success).toBe(false);
    expect(CustomAgentDefinitionSchema.safeParse({ ...definition(), color: { background: 'blue', tone: 'soft', glyph: null }, model: { kind: 'inherit', modelConfigId: 'x' } }).success).toBe(false);
  });

  it('默认图标取名称首字（表情算一个），默认颜色取七种彩色中用得最少的', () => {
    expect(defaultCustomAgentIcon('审稿')).toEqual({ kind: 'text', text: '审' });
    expect(defaultCustomAgentIcon(' 审稿')).toEqual({ kind: 'text', text: '审' });
    expect(defaultCustomAgentIcon('👨‍👩‍👧审')).toEqual({ kind: 'text', text: '👨‍👩‍👧' });
    const color = (background: 'gray' | 'teal' | 'blue' | 'violet' | 'rose' | 'orange' | 'amber' | 'olive', tone: 'soft' | 'solid' = 'soft', glyph: typeof background | null = null) => ({ background, tone, glyph });
    expect(defaultCustomAgentColor([])).toEqual({ background: 'teal', tone: 'soft', glyph: null });
    expect(defaultCustomAgentColor([color('gray'), color('gray')])).toEqual({ background: 'teal', tone: 'soft', glyph: null });
    expect(defaultCustomAgentColor([color('teal', 'solid', 'rose'), color('teal'), color('blue')])).toEqual({
      background: 'violet', tone: 'soft', glyph: null,
    });
    expect(defaultCustomAgentColor([
      color('teal'), color('blue'), color('violet'), color('rose'), color('orange'), color('amber'), color('olive'),
    ])).toEqual({ background: 'teal', tone: 'soft', glyph: null });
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
    })).toMatchObject({ kind: 'agent', agentId: null });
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
