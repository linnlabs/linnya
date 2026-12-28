import { describe, expect, it } from 'vitest';
import type { CustomAgentDefinition } from '@app/schemas/custom-agents';
import { CUSTOM_AGENT_MESSAGE_FALLBACKS } from '@/domains/custom-agents/definitions/customAgentMessageCatalog';
import type { CustomAgentMessageResolver } from '@/domains/custom-agents/definitions/customAgentMessages';

import { formatRunCustomAgentChangedFields } from './formatRunCustomAgentChangedFields';
import { formatRunCustomAgentDetailLine } from './formatRunCustomAgentDetailLine';
import { resolveRunCustomAgentUndoNotice } from './resolveRunCustomAgentUndoNotice';

const message: CustomAgentMessageResolver = (key, params) => {
  const template: string = CUSTOM_AGENT_MESSAGE_FALLBACKS[key];
  if (!params) return template;
  return template.replace(/\{(\w+)\}/gu, (match, name: string) => {
    const value = params[name];
    return value === undefined ? match : String(value);
  });
};

const PROJECT_NAMES: Readonly<Record<string, string>> = {
  'p-release': '新品发布',
  'p-whitepaper': '品牌白皮书',
};
const resolveProjectName = (projectId: string): string | null => PROJECT_NAMES[projectId] ?? null;
const DEFINITION: CustomAgentDefinition = {
  name: '审稿',
  description: '给文章挑毛病',
  systemPrompt: '逐处指出问题',
  icon: { kind: 'text', text: '审' },
  color: { background: 'rose', tone: 'soft', glyph: null },
  skills: { mode: 'all' },
  model: { kind: 'inherit' },
  permissionCap: 'inherit',
  invocable: true,
  canDelegate: false,
  projectIds: [],
};

describe('formatRunCustomAgentDetailLine', () => {
  it('无项目限定、模型与权限都跟随、全部技能', () => {
    expect(formatRunCustomAgentDetailLine({
      projectIds: [],
      resolveProjectName,
      model: { kind: 'inherit' },
      permissionCap: 'inherit',
      skills: { mode: 'all' },
    }, message)).toBe('所有项目 · 跟随对话的模型和权限 · 用全部 Skill');
  });

  it('多个项目用顿号，指定技能写数量', () => {
    expect(formatRunCustomAgentDetailLine({
      projectIds: ['p-release', 'p-whitepaper'],
      resolveProjectName,
      model: { kind: 'inherit' },
      permissionCap: 'inherit',
      skills: { mode: 'selected', names: ['skill-a', 'skill-b'] },
    }, message)).toBe('新品发布、品牌白皮书 · 跟随对话的模型和权限 · 用 2 个 Skill');
  });

  it('固定模型和固定权限分别写，模型用模型目录里的名字', () => {
    expect(formatRunCustomAgentDetailLine({
      projectIds: ['p-release'],
      resolveProjectName,
      model: { kind: 'fixed', modelConfigId: 'model-gpt' },
      modelName: 'GPT-5',
      permissionCap: 'read_only',
      skills: { mode: 'none' },
    }, message)).toBe('新品发布 · 模型：GPT-5 · 权限：只读 · 不用 Skill');
  });

  it('模型跟随但权限固定时分别写，不合成跟随对话的模型和权限', () => {
    expect(formatRunCustomAgentDetailLine({
      projectIds: ['p-release'],
      resolveProjectName,
      model: { kind: 'inherit' },
      permissionCap: 'standard',
      skills: { mode: 'all' },
    }, message)).toBe('新品发布 · 模型：跟随对话 · 权限：最高到标准 · 用全部 Skill');
  });

  it('模型固定但权限跟随也分别写', () => {
    expect(formatRunCustomAgentDetailLine({
      projectIds: [],
      resolveProjectName,
      model: { kind: 'fixed', modelConfigId: 'model-gpt' },
      modelName: 'GPT-5',
      permissionCap: 'inherit',
      skills: { mode: 'none' },
    }, message)).toBe('所有项目 · 模型：GPT-5 · 权限：跟随对话 · 不用 Skill');
  });

  it('项目名查不到时不显示编号；全部查不到时省略整段且不留多余分隔点', () => {
    expect(formatRunCustomAgentDetailLine({
      projectIds: ['p-release', 'p-missing'],
      resolveProjectName,
      model: { kind: 'inherit' },
      permissionCap: 'inherit',
      skills: { mode: 'all' },
    }, message)).toBe('新品发布 · 跟随对话的模型和权限 · 用全部 Skill');
    expect(formatRunCustomAgentDetailLine({
      projectIds: ['p-missing', 'p-gone'],
      resolveProjectName,
      model: { kind: 'inherit' },
      permissionCap: 'inherit',
      skills: { mode: 'all' },
    }, message)).toBe('跟随对话的模型和权限 · 用全部 Skill');
  });

  it('模型名查不到时不显示编号，写模型已不可用', () => {
    expect(formatRunCustomAgentDetailLine({
      projectIds: [],
      resolveProjectName,
      model: { kind: 'fixed', modelConfigId: 'model-missing' },
      modelName: null,
      permissionCap: 'inherit',
      skills: { mode: 'none' },
    }, message)).toBe('所有项目 · 模型：已不可用 · 权限：跟随对话 · 不用 Skill');
  });
});

describe('formatRunCustomAgentChangedFields', () => {
  it('按 changed_fields 顺序使用编辑页字段名称', () => {
    expect(formatRunCustomAgentChangedFields(['description', 'systemPrompt'], message))
      .toBe('已修改：什么时候用它、系统提示词');
    expect(formatRunCustomAgentChangedFields(['projectIds', 'skills'], message))
      .toBe('已修改：项目、Skill');
  });
});

describe('resolveRunCustomAgentUndoNotice', () => {
  it('撤销修改和撤销新建分别提示', () => {
    expect(resolveRunCustomAgentUndoNotice({
      status: 'ok',
      agent: {
        id: 'agent-1', version: 2, definition: DEFINITION,
        createdAt: 1, updatedAt: 2, deletedAt: null,
      },
    }, '审稿', message)).toEqual({ text: '已撤销对“审稿”的修改', tone: 'success' });

    expect(resolveRunCustomAgentUndoNotice({
      status: 'ok',
      agent: {
        id: 'agent-1', version: 2, definition: DEFINITION,
        createdAt: 1, updatedAt: 2, deletedAt: 9,
      },
    }, '审稿', message)).toEqual({ text: '已撤销，“审稿”已删除', tone: 'success' });
  });

  it('后来又被修改过时不撤销并说明', () => {
    expect(resolveRunCustomAgentUndoNotice({ status: 'failed', code: 'changed_later' }, '审稿', message))
      .toEqual({ text: '它后来又被修改过，没有撤销', tone: 'error' });
  });

  it('其他业务失败沿用管理页文案', () => {
    expect(resolveRunCustomAgentUndoNotice({ status: 'failed', code: 'not_found' }, '审稿', message))
      .toEqual({ text: '找不到该 Agent。', tone: 'error' });
  });
});
