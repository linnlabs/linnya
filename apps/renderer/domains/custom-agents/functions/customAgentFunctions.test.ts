import { describe, expect, it } from 'vitest';
import type { CustomAgentDefinition } from '@app/schemas/custom-agents';
import type { CustomAgentListItem } from '@app/schemas/custom-agent-requests';
import { CUSTOM_AGENT_MESSAGE_FALLBACKS } from '../definitions/customAgentMessageCatalog';
import type { CustomAgentMessageResolver } from '../definitions/customAgentMessages';
import { formatCustomAgentAttribution } from './customAgentAttribution';
import {
  createNewCustomAgentDraft,
  draftFromDefinition,
  draftToDefinition,
  hasCustomAgentFieldErrors,
  isCustomAgentDraftDirty,
  resolveDraftPreviewIcon,
  validateCustomAgentDraft,
} from './customAgentDraft';
import { ALL_PROJECTS_FILTER, filterCustomAgentsByProject, formatAgentProjectSummary } from './customAgentFilters';

const message: CustomAgentMessageResolver = (key, params) => {
  let template: string = CUSTOM_AGENT_MESSAGE_FALLBACKS[key];
  if (params) {
    for (const [name, value] of Object.entries(params)) {
      template = template.split(`{${name}}`).join(String(value));
    }
  }
  return template;
};

const fullDefinition: CustomAgentDefinition = {
  name: '审稿',
  description: '给文章挑毛病，逐处提修改意见。',
  systemPrompt: '你是一位严格的编辑。',
  icon: { kind: 'custom', iconId: 'icon-custom-1' },
  color: 'rose',
  skills: { mode: 'selected', names: ['linnya-markdown', 'uninstalled-brand-guide'] },
  model: { kind: 'fixed', modelConfigId: 'deleted-model-999' },
  permissionCap: 'read_only',
  invocable: true,
  canDelegate: true,
  projectIds: ['proj-1', 'proj-2'],
};

describe('customAgentDraft', () => {
  it('草稿与合同往返不丢字段，完整保留未安装技能与不可用模型', () => {
    const draft = draftFromDefinition(fullDefinition);
    const roundTripped = draftToDefinition(draft, false);

    expect(roundTripped).toEqual(fullDefinition);
    expect(isCustomAgentDraftDirty(draft, fullDefinition)).toBe(false);

    // 修改其他字段时，不存在的模型和未安装的技能原样保留。
    const edited = { ...draft, description: '修订后的说明' };
    const saved = draftToDefinition(edited, false);
    expect(saved.model).toEqual({ kind: 'fixed', modelConfigId: 'deleted-model-999' });
    expect(saved.skills).toEqual({ mode: 'selected', names: ['linnya-markdown', 'uninstalled-brand-guide'] });
    expect(saved.icon).toEqual({ kind: 'custom', iconId: 'icon-custom-1' });
  });

  it('新建草稿按规则自动挑色、随名称实时派生首字图标，并带入默认项目', () => {
    const initial = createNewCustomAgentDraft({
      usedColors: ['teal', 'blue'],
      defaultProjectId: 'proj-alpha',
    });

    expect(initial.color).toBe('violet');
    expect(initial.projectIds).toEqual(['proj-alpha']);
    expect(resolveDraftPreviewIcon(initial, true)).toEqual({ kind: 'text', text: '' });
    expect(isCustomAgentDraftDirty(initial, null, initial)).toBe(false);

    const typed = { ...initial, name: '查证助手' };
    expect(resolveDraftPreviewIcon(typed, true)).toEqual({ kind: 'text', text: '查' });
    expect(isCustomAgentDraftDirty(typed, null, initial)).toBe(true);

    const ready = { ...typed, description: '核对事实', systemPrompt: '逐条查证' };
    const definition = draftToDefinition(ready, true);
    expect(definition.icon).toEqual({ kind: 'text', text: '查' });
    expect(definition.color).toBe('violet');
    expect(definition.projectIds).toEqual(['proj-alpha']);
  });

  it('准确判断是否有未保存改动', () => {
    const draft = draftFromDefinition(fullDefinition);
    expect(isCustomAgentDraftDirty(draft, fullDefinition)).toBe(false);

    // 仅名称前后多空格不算实质改动。
    expect(isCustomAgentDraftDirty({ ...draft, name: '  审稿  ' }, fullDefinition)).toBe(false);

    // 任意核心字段变化都标为有改动。
    expect(isCustomAgentDraftDirty({ ...draft, name: '终审' }, fullDefinition)).toBe(true);
    expect(isCustomAgentDraftDirty({ ...draft, invocable: false }, fullDefinition)).toBe(true);
    expect(isCustomAgentDraftDirty({ ...draft, canDelegate: false }, fullDefinition)).toBe(true);
    expect(isCustomAgentDraftDirty({ ...draft, permissionCap: 'standard' }, fullDefinition)).toBe(true);
    expect(isCustomAgentDraftDirty({ ...draft, model: { kind: 'inherit' } }, fullDefinition)).toBe(true);
    expect(isCustomAgentDraftDirty({ ...draft, projectIds: ['proj-1'] }, fullDefinition)).toBe(true);
    expect(isCustomAgentDraftDirty({ ...draft, skillsMode: 'none' }, fullDefinition)).toBe(true);

    // 切到“全部”再切回“指定”且名单未变时，仍视为未改动。
    const toggledBack = { ...draft, skillsMode: 'all' as const };
    expect(isCustomAgentDraftDirty(toggledBack, fullDefinition)).toBe(true);
    expect(isCustomAgentDraftDirty({ ...toggledBack, skillsMode: 'selected' }, fullDefinition)).toBe(false);
  });

  it('校验必填项、名称控制字符与“指定技能”非空约束', () => {
    const empty = createNewCustomAgentDraft({ usedColors: [], defaultProjectId: null });
    const errors = validateCustomAgentDraft(empty, message);
    expect(hasCustomAgentFieldErrors(errors)).toBe(true);
    expect(errors.name).toBeTruthy();
    expect(errors.description).toBeTruthy();
    expect(errors.systemPrompt).toBeTruthy();

    const withSelectedEmpty = {
      ...empty,
      name: '带换行\n名',
      description: '说明',
      systemPrompt: '提示词',
      skillsMode: 'selected' as const,
      selectedSkills: [],
    };
    const nextErrors = validateCustomAgentDraft(withSelectedEmpty, message);
    expect(nextErrors.name).toContain('换行');
    expect(nextErrors.skills).toBeTruthy();
    expect(nextErrors.description).toBeUndefined();
    expect(nextErrors.systemPrompt).toBeUndefined();
  });
});

describe('customAgentAttribution', () => {
  const formatTime = (ms: number) => (ms === 1000 ? '12月8日' : '昨天');

  it('仅创建过一次时只写创建人', () => {
    const userCreated = formatCustomAgentAttribution(
      {
        version: 1,
        created_by: { kind: 'user' },
        created_at: 1000,
        updated_by: { kind: 'user' },
        updated_at: 1000,
      },
      { formatTime, message },
    );
    expect(userCreated).toBe('你创建于 12月8日');
  });

  it('支持用户、内置/自定义 Agent 与外部 Agent 三种修改人文案', () => {
    const editedByLinnya = formatCustomAgentAttribution(
      {
        version: 2,
        created_by: { kind: 'user' },
        created_at: 1000,
        updated_by: { kind: 'agent', agentId: null, conversationId: 'conv-1', runId: 'run-1' },
        updated_at: 2000,
      },
      { formatTime, message },
    );
    expect(editedByLinnya).toBe('你创建于 12月8日 · Linnya 于昨天修改');

    const createdByExternal = formatCustomAgentAttribution(
      {
        version: 2,
        created_by: { kind: 'external', name: 'Claude Code' },
        created_at: 1000,
        updated_by: { kind: 'agent', agentId: 'research-agent', conversationId: 'conv-2', runId: 'run-2' },
        updated_at: 2000,
      },
      { formatTime, message, resolveAgentName: id => (id === 'research-agent' ? '研究' : null) },
    );
    expect(createdByExternal).toBe('Claude Code 创建于 12月8日 · 研究于昨天修改');

    const unnamedExternal = formatCustomAgentAttribution(
      {
        version: 1,
        created_by: { kind: 'external', name: null },
        created_at: 1000,
        updated_by: { kind: 'external', name: null },
        updated_at: 1000,
      },
      { formatTime, message },
    );
    expect(unnamedExternal).toBe('外部程序创建于 12月8日');
  });
});

describe('customAgentFilters', () => {
  function makeListItem(id: string, projectIds: string[]): CustomAgentListItem {
    return {
      id,
      version: 1,
      name: id,
      description: 'desc',
      icon: { kind: 'text', text: 'A' },
      color: 'teal',
      project_ids: projectIds,
      updated_at: 1000,
      invocable: true,
      can_delegate: false,
    };
  }

  it('按项目筛选时：该项目 Agent 排前，所有项目排后，其余项目隐藏', () => {
    const items = [
      makeListItem('global', []),
      makeListItem('other', ['p2']),
      makeListItem('shared', ['p1', 'p2']),
      makeListItem('only-p1', ['p1']),
    ];

    expect(filterCustomAgentsByProject(items, ALL_PROJECTS_FILTER).map(a => a.id)).toEqual([
      'global', 'other', 'shared', 'only-p1',
    ]);
    expect(filterCustomAgentsByProject(items, 'p1').map(a => a.id)).toEqual([
      'shared', 'only-p1', 'global',
    ]);
    expect(filterCustomAgentsByProject(items, 'p3').map(a => a.id)).toEqual(['global']);
  });

  it('格式化右侧项目摘要：无限定显示“所有项目”，多个用顿号连接', () => {
    const names = new Map([['p1', '新品发布'], ['p2', '品牌白皮书']]);
    const options = { allProjectsLabel: '所有项目', separator: '、' };

    expect(formatAgentProjectSummary([], id => names.get(id) ?? null, options)).toBe('所有项目');
    expect(formatAgentProjectSummary(['p1', 'p2'], id => names.get(id) ?? null, options)).toBe('新品发布、品牌白皮书');
    expect(formatAgentProjectSummary(['missing'], id => names.get(id) ?? null, options)).toBe('所有项目');
  });
});
