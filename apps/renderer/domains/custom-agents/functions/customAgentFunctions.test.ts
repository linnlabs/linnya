import { describe, expect, it } from 'vitest';
import {
  CUSTOM_AGENT_MAX_SELECTED_SKILLS,
  CUSTOM_AGENT_RESTORE_WINDOW_MS,
  type CustomAgentDefinition,
} from '@app/schemas/custom-agents';
import type { CustomAgentListItem } from '@app/schemas/custom-agent-requests';
import { CUSTOM_AGENT_MESSAGE_CATALOG, CUSTOM_AGENT_MESSAGE_FALLBACKS } from '../definitions/customAgentMessageCatalog';
import type { CustomAgentMessageResolver } from '../definitions/customAgentMessages';
import { formatCustomAgentAttribution } from './customAgentAttribution';
import {
  createNewCustomAgentDraft,
  draftFromDefinition,
  draftToDefinition,
  hasCustomAgentFieldErrors,
  isCustomAgentDraftDirty,
  resolveDraftPreviewIcon,
  resolveVisibleCustomAgentFieldErrors,
  validateCustomAgentDraft,
} from './customAgentDraft';
import {
  buildDuplicateAgentName,
  buildRenameRestoreSuggestion,
  createDuplicateCustomAgentDraft,
} from './customAgentDuplicate';
import {
  buildAddableProjectOptions,
  buildCustomAgentModelOptions,
  EMPTY_OPTION_VALUE,
  INHERIT_MODEL_VALUE,
} from './customAgentEditorOptions';
import { ALL_PROJECTS_FILTER, filterCustomAgentsByProject, formatAgentProjectSummary } from './customAgentFilters';
import {
  buildVersionSettingsRows,
  formatVersionRowActor,
  formatVersionSavedSubtitle,
} from './customAgentHistory';
import {
  computeDeletedAgentRetention,
  DAY_MS,
  formatDeletedAgentRetention,
} from './customAgentRetention';
import {
  listCustomAgentSkillChoices,
  toggleAllCustomAgentSkills,
  toggleCustomAgentSkill,
} from './customAgentSkillSelection';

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
  icon: { kind: 'builtin', id: 'briefcase' },
  color: { background: 'rose', tone: 'soft', glyph: null },
  skills: { mode: 'selected', names: ['linnya-markdown', 'uninstalled-brand-guide'] },
  model: { kind: 'fixed', modelConfigId: 'deleted-model-999' },
  permissionCap: 'read_only',
  invocable: true,
  canDelegate: true,
  projectIds: ['proj-1', 'proj-2'],
};

describe('customAgentDraft', () => {
  it('草稿与合同往返不丢字段，完整保留未安装技能与不可用模型', () => {
    const baseline = draftFromDefinition(fullDefinition);
    const roundTripped = draftToDefinition(baseline);

    expect(roundTripped).toEqual(fullDefinition);
    expect(isCustomAgentDraftDirty(baseline, baseline)).toBe(false);

    // 修改其他字段时，不存在的模型和未安装的技能原样保留。
    const edited = { ...baseline, description: '修订后的说明' };
    const saved = draftToDefinition(edited);
    expect(saved.model).toEqual({ kind: 'fixed', modelConfigId: 'deleted-model-999' });
    expect(saved.skills).toEqual({ mode: 'selected', names: ['linnya-markdown', 'uninstalled-brand-guide'] });
    expect(saved.icon).toEqual({ kind: 'builtin', id: 'briefcase' });
  });

  it('新建草稿默认随名称派生首字图标，一旦明确选过图标就不再跟着名称变', () => {
    const initial = createNewCustomAgentDraft({
      usedColors: [
        { background: 'teal', tone: 'soft', glyph: null },
        { background: 'blue', tone: 'soft', glyph: null },
      ],
      defaultProjectId: 'proj-alpha',
    });

    expect(initial.color).toEqual({ background: 'violet', tone: 'soft', glyph: null });
    expect(initial.projectIds).toEqual(['proj-alpha']);
    expect(resolveDraftPreviewIcon(initial)).toEqual({ kind: 'text', text: '' });
    expect(isCustomAgentDraftDirty(initial, initial)).toBe(false);

    const typed = { ...initial, name: '查证助手' };
    expect(resolveDraftPreviewIcon(typed)).toEqual({ kind: 'text', text: '查' });
    expect(isCustomAgentDraftDirty(typed, initial)).toBe(true);

    const ready = { ...typed, description: '核对事实', systemPrompt: '逐条查证' };
    const definition = draftToDefinition(ready);
    expect(definition.icon).toEqual({ kind: 'text', text: '查' });
    expect(definition.color).toEqual({ background: 'violet', tone: 'soft', glyph: null });
    expect(definition.projectIds).toEqual(['proj-alpha']);

    // 新建页明确选了内置图标后，再改名称不再退回首字图标。
    const pickedBuiltin = { ...ready, icon: { kind: 'builtin' as const, id: 'briefcase' } };
    const renamedAfterPick = { ...pickedBuiltin, name: '终审编辑' };
    expect(resolveDraftPreviewIcon(renamedAfterPick)).toEqual({ kind: 'builtin', id: 'briefcase' });
    expect(draftToDefinition(renamedAfterPick).icon).toEqual({ kind: 'builtin', id: 'briefcase' });

    // 清空图标（icon = null）后重新回到名称首字。
    const clearedIcon = { ...renamedAfterPick, icon: null };
    expect(resolveDraftPreviewIcon(clearedIcon)).toEqual({ kind: 'text', text: '终' });
  });

  it('草稿与基准草稿比较：准确判断是否有未保存改动', () => {
    const baseline = draftFromDefinition(fullDefinition);
    expect(isCustomAgentDraftDirty(baseline, baseline)).toBe(false);

    // 仅名称前后多空格不算实质改动。
    expect(isCustomAgentDraftDirty({ ...baseline, name: '  审稿  ' }, baseline)).toBe(false);
    // 颜色对象按内容比较：字段相同的新对象不算改动，任一字段变化才算。
    expect(isCustomAgentDraftDirty({ ...baseline, color: { ...baseline.color } }, baseline)).toBe(false);
    expect(isCustomAgentDraftDirty({ ...baseline, color: { ...baseline.color, glyph: 'teal' } }, baseline)).toBe(true);

    // 任意核心字段变化都标为有改动。
    expect(isCustomAgentDraftDirty({ ...baseline, name: '终审' }, baseline)).toBe(true);
    expect(isCustomAgentDraftDirty({ ...baseline, invocable: false }, baseline)).toBe(true);
    expect(isCustomAgentDraftDirty({ ...baseline, canDelegate: false }, baseline)).toBe(true);
    expect(isCustomAgentDraftDirty({ ...baseline, permissionCap: 'standard' }, baseline)).toBe(true);
    expect(isCustomAgentDraftDirty({ ...baseline, model: { kind: 'inherit' } }, baseline)).toBe(true);
    expect(isCustomAgentDraftDirty({ ...baseline, projectIds: ['proj-1'] }, baseline)).toBe(true);
    expect(isCustomAgentDraftDirty({ ...baseline, skills: { mode: 'none' } }, baseline)).toBe(true);

    // 取消一项技能再勾回来，名单只是换了先后，不算改动。
    const available = ['linnya-markdown', 'deep-research'];
    const unchecked = toggleCustomAgentSkill(baseline.skills, 'linnya-markdown', available);
    expect(isCustomAgentDraftDirty({ ...baseline, skills: unchecked }, baseline)).toBe(true);
    const checkedAgain = toggleCustomAgentSkill(unchecked, 'linnya-markdown', available);
    expect(isCustomAgentDraftDirty({ ...baseline, skills: checkedAgain }, baseline)).toBe(false);
  });

  it('校验必填项、名称控制字符与技能数量上限', () => {
    const empty = createNewCustomAgentDraft({ usedColors: [], defaultProjectId: null });
    const errors = validateCustomAgentDraft(empty, message);
    expect(hasCustomAgentFieldErrors(errors)).toBe(true);
    expect(errors.name).toBeTruthy();
    expect(errors.description).toBeTruthy();
    expect(errors.systemPrompt).toBeTruthy();

    const withTooManySkills = {
      ...empty,
      name: '带换行\n名',
      description: '说明',
      systemPrompt: '提示词',
      skills: { mode: 'selected' as const, names: Array.from({ length: CUSTOM_AGENT_MAX_SELECTED_SKILLS + 1 }, (_, index) => `skill-${index}`) },
    };
    const nextErrors = validateCustomAgentDraft(withTooManySkills, message);
    expect(nextErrors.name).toContain('换行');
    expect(nextErrors.skills).toBeTruthy();
    expect(nextErrors.description).toBeUndefined();
    expect(nextErrors.systemPrompt).toBeUndefined();
  });

  it('决定当前显示的字段错误：空白未触碰不报红，服务端错误优先显示', () => {
    const empty = createNewCustomAgentDraft({ usedColors: [], defaultProjectId: null });
    const validationErrors = validateCustomAgentDraft(empty, message);
    const untouched = { name: false, description: false, systemPrompt: false };

    expect(resolveVisibleCustomAgentFieldErrors({
      draft: empty,
      validationErrors,
      serverErrors: {},
      touched: untouched,
      attempted: false,
    })).toEqual({});

    expect(resolveVisibleCustomAgentFieldErrors({
      draft: empty,
      validationErrors,
      serverErrors: { name: '这个名称已被占用，请换一个。' },
      touched: { ...untouched, description: true },
      attempted: false,
    })).toEqual({
      name: '这个名称已被占用，请换一个。',
      description: validationErrors.description,
    });

    expect(resolveVisibleCustomAgentFieldErrors({
      draft: empty,
      validationErrors,
      serverErrors: {},
      touched: untouched,
      attempted: true,
    })).toEqual({
      name: validationErrors.name,
      description: validationErrors.description,
      systemPrompt: validationErrors.systemPrompt,
    });
  });
});

describe('customAgentSkillSelection', () => {
  const available = ['deep-research', 'linnya-markdown', 'word'];

  it('全选取消一项后记下其余名单，逐项勾满又回到全选，全部取消就是不用技能', () => {
    const withoutWord = toggleCustomAgentSkill({ mode: 'all' }, 'word', available);
    expect(withoutWord).toEqual({ mode: 'selected', names: ['deep-research', 'linnya-markdown'] });
    expect(toggleCustomAgentSkill(withoutWord, 'word', available)).toEqual({ mode: 'all' });

    const onlyWord = toggleCustomAgentSkill({ mode: 'none' }, 'word', available);
    expect(onlyWord).toEqual({ mode: 'selected', names: ['word'] });
    expect(toggleCustomAgentSkill(onlyWord, 'word', available)).toEqual({ mode: 'none' });

    expect(toggleAllCustomAgentSkills(onlyWord)).toEqual({ mode: 'all' });
    expect(toggleAllCustomAgentSkills({ mode: 'all' })).toEqual({ mode: 'none' });
  });

  it('已选但没有安装的技能仍列出并标注，改别的项时保留；列表没读到时不误标也不误判为全选', () => {
    const saved = { mode: 'selected' as const, names: ['uninstalled-brand-guide', 'word'] };
    expect(listCustomAgentSkillChoices(saved, available)).toEqual([
      { name: 'deep-research', checked: false, missing: false },
      { name: 'linnya-markdown', checked: false, missing: false },
      { name: 'word', checked: true, missing: false },
      { name: 'uninstalled-brand-guide', checked: true, missing: true },
    ]);
    expect(toggleCustomAgentSkill(saved, 'word', available)).toEqual({ mode: 'selected', names: ['uninstalled-brand-guide'] });

    expect(listCustomAgentSkillChoices(saved, null).every(choice => !choice.missing)).toBe(true);
    const dropped = toggleCustomAgentSkill(saved, 'word', null);
    expect(toggleCustomAgentSkill(dropped, 'word', null)).toEqual(saved);
  });
});

describe('customAgentEditorOptions', () => {
  it('模型选项保留已不存在的固定模型并标注不可用', () => {
    const options = buildCustomAgentModelOptions({
      currentModel: { kind: 'fixed', modelConfigId: 'retired-model' },
      pickerOptions: [{ value: 'live-1', text: 'GPT-5' }],
      knownModelIds: new Set(['live-1']),
      catalogModels: [{ id: 'retired-model', display_name: '旧模型' }],
      message,
    });
    expect(options).toEqual([
      { value: INHERIT_MODEL_VALUE, text: '跟随对话' },
      { value: 'retired-model', text: '旧模型（不可用）', disabled: true },
      { value: 'live-1', text: 'GPT-5' },
    ]);

    const unknown = buildCustomAgentModelOptions({
      currentModel: { kind: 'fixed', modelConfigId: 'missing-id' },
      pickerOptions: [],
      knownModelIds: new Set(),
      catalogModels: [],
      message,
    });
    expect(unknown[1]).toEqual({ value: 'missing-id', text: '未知模型（不可用）', disabled: true });
  });

  it('可添加的项目选项过滤已选项，为空时返回禁用占位项', () => {
    expect(buildAddableProjectOptions({
      projects: [{ id: 'p1', name: '项目一' }, { id: 'p2', name: '项目二' }],
      selectedProjectIds: ['p2'],
      emptyLabel: '没有可添加的项目',
    })).toEqual([{ value: 'p1', text: '项目一' }]);

    expect(buildAddableProjectOptions({
      projects: [{ id: 'p1', name: '项目一' }],
      selectedProjectIds: ['p1'],
      emptyLabel: '没有可添加的项目',
    })).toEqual([{ value: EMPTY_OPTION_VALUE, text: '没有可添加的项目', disabled: true }]);
  });
});

describe('customAgentAttribution', () => {
  const enMessages = CUSTOM_AGENT_MESSAGE_CATALOG.catalogs['en-US']!;
  const enMessage: CustomAgentMessageResolver = (key, params) => {
    let template: string = enMessages[key] ?? CUSTOM_AGENT_MESSAGE_FALLBACKS[key];
    if (params) {
      for (const [name, value] of Object.entries(params)) {
        template = template.split(`{${name}}`).join(String(value));
      }
    }
    return template;
  };

  it('仅创建过一次时只写创建人，中文之间不留空、中英数字之间留单空格', () => {
    const justNow = formatCustomAgentAttribution(
      {
        version: 1,
        created_by: { kind: 'user' },
        created_at: 1000,
        updated_by: { kind: 'user' },
        updated_at: 1000,
      },
      { formatTime: () => '刚刚', message },
    );
    expect(justNow).toBe('你刚刚创建');

    const unnamedExternal = formatCustomAgentAttribution(
      {
        version: 1,
        created_by: { kind: 'external', name: null },
        created_at: 1000,
        updated_by: { kind: 'external', name: null },
        updated_at: 1000,
      },
      { formatTime: () => '刚刚', message },
    );
    expect(unnamedExternal).toBe('外部程序刚刚创建');
  });

  it('支持用户、Agent（Linnya）与外部程序，以及多种中文时间格式与英文文案', () => {
    const yesterday = formatCustomAgentAttribution(
      {
        version: 2,
        created_by: { kind: 'user' },
        created_at: 1000,
        updated_by: { kind: 'agent', agentId: null, conversationId: 'conv-1', runId: 'run-1' },
        updated_at: 2000,
      },
      { formatTime: ms => (ms === 1000 ? '刚刚' : '昨天'), message },
    );
    expect(yesterday).toBe('你刚刚创建 · Linnya 昨天修改');

    const clockAndMinutes = formatCustomAgentAttribution(
      {
        version: 2,
        created_by: { kind: 'user' },
        created_at: 1000,
        updated_by: { kind: 'agent', agentId: 'research-agent', conversationId: 'conv-2', runId: 'run-2' },
        updated_at: 2000,
      },
      { formatTime: ms => (ms === 1000 ? '02:24' : '5 分钟前'), message },
    );
    expect(clockAndMinutes).toBe('你 02:24 创建 · Linnya 5 分钟前修改');

    const externalAndDate = formatCustomAgentAttribution(
      {
        version: 2,
        created_by: { kind: 'external', name: 'Claude Code' },
        created_at: 1000,
        updated_by: { kind: 'agent', agentId: null, conversationId: 'conv-3', runId: 'run-3' },
        updated_at: 2000,
      },
      { formatTime: ms => (ms === 1000 ? '12月8日' : '昨天 21:40'), message },
    );
    expect(externalAndDate).toBe('Claude Code 12月8日创建 · Linnya 昨天 21:40 修改');

    const english = formatCustomAgentAttribution(
      {
        version: 2,
        created_by: { kind: 'user' },
        created_at: 1000,
        updated_by: { kind: 'agent', agentId: null, conversationId: 'conv-4', runId: 'run-4' },
        updated_at: 2000,
      },
      { formatTime: ms => (ms === 1000 ? 'just now' : 'yesterday'), message: enMessage },
    );
    expect(english).toBe('Created by You · just now · Updated by Linnya · yesterday');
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
      color: { background: 'teal', tone: 'soft', glyph: null },
      project_ids: projectIds,
      model: { kind: 'inherit' },
      permission_cap: 'inherit',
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

  it('格式化右侧项目摘要：无限定显示“所有项目”，多个用顿号连接，全部查不到时留空', () => {
    const names = new Map([['p1', '新品发布'], ['p2', '品牌白皮书']]);
    const options = { allProjectsLabel: '所有项目', separator: '、' };

    expect(formatAgentProjectSummary([], id => names.get(id) ?? null, options)).toBe('所有项目');
    expect(formatAgentProjectSummary(['p1', 'p2'], id => names.get(id) ?? null, options)).toBe('新品发布、品牌白皮书');
    expect(formatAgentProjectSummary(['missing'], id => names.get(id) ?? null, options)).toBe('');
  });
});

describe('customAgentHistory', () => {
  it('格式化历史版本保存者副标题、列表行次要文字与只读设置行', () => {
    expect(formatVersionSavedSubtitle(
      { changedBy: { kind: 'user' }, createdAt: 1000 },
      { formatTime: () => '02:24', message },
    )).toBe('你 02:24 保存');

    expect(formatVersionSavedSubtitle(
      { changedBy: { kind: 'agent', agentId: null, conversationId: 'c1', runId: 'r1' }, createdAt: 1000 },
      { formatTime: () => '昨天', message },
    )).toBe('Linnya 昨天保存');

    expect(formatVersionRowActor(
      { changedBy: { kind: 'user' }, restored: true },
      message,
    )).toBe('你恢复自旧版本');

    expect(formatVersionRowActor(
      { changedBy: { kind: 'external', name: 'Claude Code' }, restored: false },
      message,
    )).toBe('Claude Code');

    const rows = buildVersionSettingsRows(fullDefinition, {
      knownModelNames: new Map(),
      catalogModels: [{ id: 'deleted-model-999', display_name: '旧模型' }],
      availableSkillNames: new Set(['linnya-markdown']),
      projectNamesById: new Map([['proj-1', '新品发布']]),
      message,
    });
    expect(rows).toEqual([
      { key: 'model', label: '模型', value: '旧模型（不可用）' },
      { key: 'permission', label: '权限', value: '只读' },
      { key: 'skills', label: 'Skill', value: 'linnya-markdown、uninstalled-brand-guide · 未安装' },
      { key: 'projects', label: '项目', value: '新品发布' },
      { key: 'invocable', label: '其他 Agent 可以主动找它', value: '开启' },
      { key: 'canDelegate', label: '可以派活给其他 Agent', value: '开启' },
    ]);
  });
});

describe('customAgentDuplicate', () => {
  it('按顺序生成副本名称：默认加“副本”，重名递增编号，超长截断原名保住后缀', () => {
    expect(buildDuplicateAgentName('审稿', ['审稿'], { suffix: '副本' })).toBe('审稿 副本');
    expect(buildDuplicateAgentName('审稿', ['审稿', '审稿 副本'], { suffix: '副本' })).toBe('审稿 副本 2');
    expect(buildDuplicateAgentName('Review', ['review', 'REVIEW Copy', 'review copy 2'], { suffix: 'Copy' })).toBe('Review Copy 3');

    // 超长原名（40 字）加后缀不超过 40 字符上限。
    const maxName = '长'.repeat(40);
    const dup1 = buildDuplicateAgentName(maxName, [maxName], { suffix: '副本' });
    expect(dup1.length).toBeLessThanOrEqual(40);
    expect(dup1.endsWith(' 副本')).toBe(true);

    const dup2 = buildDuplicateAgentName(maxName, [maxName, dup1], { suffix: '副本' });
    expect(dup2.length).toBeLessThanOrEqual(40);
    expect(dup2.endsWith(' 副本 2')).toBe(true);
  });

  it('生成换名恢复建议名并完整复制定义到新建草稿', () => {
    expect(buildRenameRestoreSuggestion('审稿', ['审稿'])).toBe('审稿 2');
    expect(buildRenameRestoreSuggestion('审稿', ['审稿', '审稿 2'])).toBe('审稿 3');

    const duplicated = createDuplicateCustomAgentDraft(fullDefinition, '审稿 副本');
    expect(duplicated.name).toBe('审稿 副本');
    expect(duplicated.icon).toEqual(fullDefinition.icon);
    expect(duplicated.color).toEqual(fullDefinition.color);
    expect(duplicated.skills).toEqual({ mode: 'selected', names: ['linnya-markdown', 'uninstalled-brand-guide'] });
    expect(duplicated.projectIds).toEqual(['proj-1', 'proj-2']);
  });
});

describe('customAgentRetention', () => {
  it('按 30 天窗口计算已删天数、剩余天数与过期状态', () => {
    const deletedAt = 1_000_000;
    expect(computeDeletedAgentRetention(deletedAt, deletedAt + 1000)).toEqual({
      expired: false,
      daysSinceDeleted: 0,
      daysRemaining: 30,
    });
    expect(formatDeletedAgentRetention(deletedAt, deletedAt + 1000, message)).toBe('今天删除，30 天后清除');

    expect(computeDeletedAgentRetention(deletedAt, deletedAt + 3 * DAY_MS + 3600_000)).toEqual({
      expired: false,
      daysSinceDeleted: 3,
      daysRemaining: 27,
    });
    expect(formatDeletedAgentRetention(deletedAt, deletedAt + 3 * DAY_MS, message)).toBe('3 天前删除，27 天后清除');

    expect(computeDeletedAgentRetention(deletedAt, deletedAt + CUSTOM_AGENT_RESTORE_WINDOW_MS + 1).expired).toBe(true);
  });
});
