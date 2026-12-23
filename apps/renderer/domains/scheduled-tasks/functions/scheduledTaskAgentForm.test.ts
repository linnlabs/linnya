import { defineComponent } from 'vue';
import { describe, expect, it } from 'vitest';
import type { ModelPickerSnapshot } from '@app/schemas/model-picker';
import type { UserAgentEntry, UserAgentProjectSummary } from '@/domains/conversation/features/user-agents';
import {
  buildScheduledTaskAgentOptions,
  buildScheduledTaskPermissionOptions,
  resolveScheduledTaskEffectivePermission,
  resolveScheduledTaskFormModel,
} from './scheduledTaskAgentForm';

const StubIcon = defineComponent({ name: 'StubIcon', render: () => null });

const ICONS = {
  defaultIcon: StubIcon,
  researchIcon: StubIcon,
  otherProjectsIcon: StubIcon,
  avatarClassName: 'input-action-menu-option-avatar',
  folderClassName: 'input-action-menu-option-folder',
} as const;

const LABELS = {
  agentDefault: '默认 Agent',
  agentResearch: '研究 Agent',
  otherProjectsSubmenu: '其他项目的 Agent',
} as const;

const PROJECTS: readonly UserAgentProjectSummary[] = [
  { id: 'p1', name: '新品发布' },
  { id: 'p2', name: '品牌白皮书' },
  { id: 'p3', name: '客户访谈' },
];

function makeAgent(overrides: Partial<UserAgentEntry> & Pick<UserAgentEntry, 'agentId' | 'name'>): UserAgentEntry {
  return {
    description: '说明',
    icon: { kind: 'text', text: overrides.name[0] ?? 'A' },
    color: { background: 'teal', tone: 'soft', glyph: null },
    projectIds: [],
    model: { kind: 'inherit' },
    permissionCap: 'inherit',
    ...overrides,
  };
}

function makeSnapshot(modelId: string, available = true): ModelPickerSnapshot {
  return {
    providers: [{
      configured_provider_id: 'openai-1',
      provider_definition_id: 'openai',
      provider_connection_definition_id: 'openai-1',
      display_name: 'OpenAI',
      connection_display_name: 'OpenAI',
      can_refresh_models: true,
      kind: 'direct',
      credential_kind: 'api_key',
      picker_enabled: true,
      credential_available: available,
      unadmitted_models: [],
      models: [{
        materialized: true,
        model_config_id: modelId,
        provider_model_id: 'gpt-5',
        display_name: 'GPT-5',
        picker_enabled: true,
        runtime_available: available,
        capabilities: ['chat'],
        image_input: false,
      }],
    }],
    custom_models: [],
    unassigned_unadmitted_models: [],
  };
}

describe('buildScheduledTaskAgentOptions', () => {
  it('没有自定义 Agent 时保持默认与研究两项，与原样一致', () => {
    const options = buildScheduledTaskAgentOptions({
      agents: [],
      projects: PROJECTS,
      projectId: 'p1',
      labels: LABELS,
      icons: ICONS,
    });

    expect(options).toEqual([
      { value: 'default', text: '默认 Agent' },
      { value: 'research', text: '研究 Agent' },
    ]);
  });

  it('按内置 → 分隔线 → 当前项目 → 不限项目 → 其他项目的 Agent 子菜单排序，换项目后重新分组', () => {
    const agents: readonly UserAgentEntry[] = [
      makeAgent({ agentId: 'custom:a1', name: '审稿', projectIds: ['p1'] }),
      makeAgent({ agentId: 'custom:a2', name: '翻译', projectIds: [] }),
      makeAgent({ agentId: 'custom:a3', name: '合同', projectIds: ['p2'] }),
      makeAgent({ agentId: 'custom:a4', name: '竞品跟踪', projectIds: ['p2', 'p3'] }),
    ];

    const forP1 = buildScheduledTaskAgentOptions({
      agents,
      projects: PROJECTS,
      projectId: 'p1',
      labels: LABELS,
      icons: ICONS,
    });

    expect(forP1.map(item => (item.isSeparator ? '---' : item.text))).toEqual([
      '默认 Agent',
      '研究 Agent',
      '---',
      '审稿',
      '翻译',
      '其他项目的 Agent',
    ]);
    expect(forP1[0]?.iconComponent).toBe(StubIcon);
    expect(forP1[1]?.iconComponent).toBe(StubIcon);

    const p1Submenu = forP1[5]?.children ?? [];
    expect(p1Submenu.map(item => (item.isSeparator ? '---' : item.isGroup ? `[${item.label}]` : item.text))).toEqual([
      '[品牌白皮书]',
      '合同',
      '竞品跟踪',
      '---',
      '[客户访谈]',
      '竞品跟踪',
    ]);

    // 切到项目 p2 后：合同与竞品跟踪提升到主列表，审稿退入子菜单。
    const forP2 = buildScheduledTaskAgentOptions({
      agents,
      projects: PROJECTS,
      projectId: 'p2',
      labels: LABELS,
      icons: ICONS,
    });
    expect(forP2.map(item => (item.isSeparator ? '---' : item.text))).toEqual([
      '默认 Agent',
      '研究 Agent',
      '---',
      '合同',
      '竞品跟踪',
      '翻译',
      '其他项目的 Agent',
    ]);
    const p2Submenu = forP2[6]?.children ?? [];
    expect(p2Submenu.map(item => (item.isSeparator ? '---' : item.isGroup ? `[${item.label}]` : item.text))).toEqual([
      '[新品发布]',
      '审稿',
    ]);
  });

  it('编辑已删除 Agent 的旧任务时，在最顶部加禁用的已删除项', () => {
    const options = buildScheduledTaskAgentOptions({
      agents: [makeAgent({ agentId: 'custom:a1', name: '查证', projectIds: ['p1'] })],
      projects: PROJECTS,
      projectId: 'p1',
      deletedAgent: { value: 'custom:gone', label: '旧审稿（已删除）' },
      labels: LABELS,
      icons: ICONS,
    });

    expect(options[0]).toMatchObject({
      value: 'custom:gone',
      text: '旧审稿（已删除）',
      disabled: true,
    });
    expect(options[1]?.value).toBe('default');
  });
});

describe('模型与权限推导', () => {
  it('固定模型可用时锁定显示模型名，不可用时显示“模型不可用”，换回跟随模型后解锁', () => {
    const fixedAgent = makeAgent({
      agentId: 'custom:review',
      name: '审稿',
      model: { kind: 'fixed', modelConfigId: 'm-gpt5' },
    });
    const labels = {
      fixedByAgent: (name: string) => `由“${name}”指定`,
      loading: '正在读取…',
      modelUnavailable: '模型不可用',
    };

    expect(resolveScheduledTaskFormModel({
      selectedAgent: fixedAgent,
      pickerSnapshot: makeSnapshot('m-gpt5', true),
      resolveCatalogModelName: () => null,
      labels,
    })).toEqual({
      locked: true,
      displayText: 'GPT-5',
      tooltip: '由“审稿”指定',
    });

    expect(resolveScheduledTaskFormModel({
      selectedAgent: fixedAgent,
      pickerSnapshot: makeSnapshot('m-gpt5', false),
      resolveCatalogModelName: () => 'GPT-5',
      labels,
    })).toEqual({
      locked: true,
      displayText: '模型不可用',
      tooltip: '由“审稿”指定',
    });

    // 模型列表还没读完：不误报不可用。
    expect(resolveScheduledTaskFormModel({
      selectedAgent: fixedAgent,
      pickerSnapshot: null,
      resolveCatalogModelName: () => null,
      labels,
    })).toMatchObject({ locked: true, displayText: '正在读取…' });

    const inheritAgent = makeAgent({ agentId: 'custom:plain', name: '翻译', model: { kind: 'inherit' } });
    expect(resolveScheduledTaskFormModel({
      selectedAgent: inheritAgent,
      pickerSnapshot: makeSnapshot('m-gpt5', true),
      resolveCatalogModelName: () => null,
      labels,
    })).toEqual({ locked: false });
  });

  it('权限上限低于用户选择时收低生效档位并禁用更高档位；换回无上限后恢复原档位', () => {
    const readOnlyAgent = makeAgent({
      agentId: 'custom:ro',
      name: '审稿',
      permissionCap: 'read_only',
    });
    const standardAgent = makeAgent({
      agentId: 'custom:std',
      name: '查证',
      permissionCap: 'standard',
    });

    expect(resolveScheduledTaskEffectivePermission('full_access', readOnlyAgent.permissionCap)).toBe('read_only');
    expect(resolveScheduledTaskEffectivePermission('standard', standardAgent.permissionCap)).toBe('standard');
    expect(resolveScheduledTaskEffectivePermission('full_access', standardAgent.permissionCap)).toBe('standard');
    expect(resolveScheduledTaskEffectivePermission('full_access', 'inherit')).toBe('full_access');

    const roOptions = buildScheduledTaskPermissionOptions({
      selectedAgent: readOnlyAgent,
      levelLabel: level => level,
      levelDescription: level => `desc:${level}`,
      exceedsCapReason: name => `超出“${name}”的权限上限`,
    });
    expect(roOptions.map(option => ({
      value: option.value,
      disabled: Boolean(option.disabled),
      disabledReason: option.disabledReason,
    }))).toEqual([
      { value: 'read_only', disabled: false, disabledReason: undefined },
      { value: 'standard', disabled: true, disabledReason: '超出“审稿”的权限上限' },
      { value: 'full_access', disabled: true, disabledReason: '超出“审稿”的权限上限' },
    ]);

    const inheritOptions = buildScheduledTaskPermissionOptions({
      selectedAgent: null,
      levelLabel: level => level,
      levelDescription: level => `desc:${level}`,
      exceedsCapReason: name => `超出“${name}”的权限上限`,
    });
    expect(inheritOptions.every(option => !option.disabled && !option.disabledReason)).toBe(true);
  });
});
