// @vitest-environment jsdom
import { createPinia, setActivePinia, type Pinia } from 'pinia';
import { createApp, defineComponent, h, nextTick, type App } from 'vue';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CustomAgent, CustomAgentDefinition } from '@app/schemas/custom-agents';
import type {
  CustomAgentGetRequest,
  CustomAgentMutationResult,
  CustomAgentUpdateRequest,
} from '@app/schemas/custom-agent-requests';
import { registerSettingsContribution } from '@/domains/settings/public';
import SettingsModal from '@/domains/settings/ui/SettingsModal.vue';
import type { Project } from '@/domains/workspace/definitions/project';
import { useWorkspaceProjectsStore } from '@/domains/workspace/store';
import { useUIStore } from '@/shared/stores/ui';
import { openCustomAgentsSettings } from '../orchestration/openCustomAgentsSettings';
import { refreshCustomAgents } from '../orchestration/refreshCustomAgents';
import { registerCustomAgentsHostPort } from '../registry/customAgentsHostPort';
import { ensureCustomAgentsSettingsContributionRegistered } from '../registry/registerCustomAgentsSettingsContribution';

// 右栏读模型目录与已安装 Skill，和这里要验的打开、离开、试聊无关。
vi.mock('./CustomAgentEditorSidebar.vue', () => ({ default: { template: '<aside />' } }));

const PROJECT_A = 'project-a';
const PROJECT_B = 'project-b';

function definition(name: string, projectIds: string[]): CustomAgentDefinition {
  return {
    name,
    description: `${name}的说明`,
    systemPrompt: `你是${name}`,
    icon: { kind: 'text', text: name.slice(0, 1) },
    color: { background: 'blue', tone: 'soft', glyph: null },
    skills: { mode: 'all' },
    model: { kind: 'inherit' },
    permissionCap: 'inherit',
    invocable: true,
    canDelegate: false,
    projectIds,
  };
}

function project(id: string, name: string): Project {
  return {
    id, name, description: null, icon: null, systemRole: null, canDelete: true, createdAt: 1, updatedAt: 1,
  };
}

const actor = { kind: 'user' as const };
let agents: Map<string, CustomAgent>;
let failNextUpdate: CustomAgentMutationResult | null;
let openTryChat: ReturnType<typeof vi.fn<(agentId: string) => Promise<void>>>;
let app: App;
let host: HTMLElement;
let pinia: Pinia;

/** 主进程里的 Agent 存储：保存真的改数据，再次读取能看到新版本。 */
function installAgentApi(): void {
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    value: {
      customAgents: {
        list: async () => ({
          agents: [...agents.values()].map(agent => ({
            id: agent.id,
            version: agent.version,
            name: agent.definition.name,
            description: agent.definition.description,
            icon: agent.definition.icon,
            color: agent.definition.color,
            project_ids: agent.definition.projectIds,
            model: agent.definition.model,
            permission_cap: agent.definition.permissionCap,
            updated_at: agent.updatedAt,
            invocable: agent.definition.invocable,
            can_delegate: agent.definition.canDelegate,
          })),
        }),
        listDeleted: async () => ({ agents: [] }),
        get: async ({ id }: CustomAgentGetRequest) => {
          const agent = agents.get(id);
          if (!agent) return { status: 'not_found' };
          return {
            status: 'ok',
            agent: {
              id,
              version: agent.version,
              definition: agent.definition,
              created_by: actor,
              created_at: agent.createdAt,
              updated_by: actor,
              updated_at: agent.updatedAt,
              deleted_at: null,
            },
          };
        },
        update: async (request: CustomAgentUpdateRequest) => {
          if (failNextUpdate) {
            const failure = failNextUpdate;
            failNextUpdate = null;
            return failure;
          }
          const current = agents.get(request.id);
          if (!current) throw new Error('unknown agent');
          const saved = { ...current, version: current.version + 1, definition: request.definition };
          agents.set(request.id, saved);
          return { status: 'ok', agent: saved };
        },
      },
    },
  });
}

/** 异步页面、IPC 与确认框都要几轮微任务才落定。 */
async function settle(): Promise<void> {
  for (let round = 0; round < 8; round += 1) {
    await new Promise(resolve => setTimeout(resolve, 0));
    await nextTick();
  }
}

const find = <T extends HTMLElement>(selector: string): T | null => document.querySelector<T>(selector);
const description = () => find<HTMLTextAreaElement>('#custom-agent-description');
const tab = (id: string) => find<HTMLButtonElement>(`[data-tab-id="${id}"]`);
const selectedTab = () => find('[role="tab"][aria-selected="true"]')?.dataset.tabId;
const listText = () => find('[data-testid="custom-agent-list"]')?.textContent ?? '';
const discardDialog = () => find('[role="alertdialog"]');

function dialogButton(text: string): HTMLButtonElement {
  const button = [...(discardDialog()?.querySelectorAll('button') ?? [])]
    .find(item => item.textContent?.trim() === text);
  if (!button) throw new Error(`dialog button not found: ${text}`);
  return button;
}

async function editDescription(text: string): Promise<void> {
  const field = description();
  if (!field) throw new Error('editor is not open');
  field.value = text;
  field.dispatchEvent(new Event('input', { bubbles: true }));
  await settle();
}

async function pressEscape(): Promise<void> {
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await settle();
}

async function clickBackdrop(): Promise<void> {
  const overlay = find('.settings-modal-overlay');
  overlay?.dispatchEvent(new Event('pointerdown', { bubbles: true }));
  overlay?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await settle();
}

beforeAll(async () => {
  // 页面按需加载；先载入一次，用例里只等业务动作。
  await import('./CustomAgentsSettingsPage.vue');
  registerSettingsContribution({
    id: 'appearance', title: '外观', group: 'general', order: 0,
    component: defineComponent({ render: () => h('p', '外观设置') }),
  });
  ensureCustomAgentsSettingsContributionRegistered();
});

beforeEach(async () => {
  pinia = createPinia();
  setActivePinia(pinia);
  failNextUpdate = null;
  agents = new Map([
    ['agent-a', '审稿', [PROJECT_A]],
    ['agent-b', '周报', [PROJECT_B]],
  ].map(([id, name, projectIds]) => [String(id), {
    id: String(id),
    version: 1,
    definition: definition(String(name), [...projectIds]),
    createdAt: 1,
    updatedAt: 1,
    deletedAt: null,
  }]));
  installAgentApi();
  openTryChat = vi.fn(async () => {});
  registerCustomAgentsHostPort({ countScheduledTasks: () => 0, openTryChat });
  useWorkspaceProjectsStore().replaceProjects([
    project(PROJECT_A, '新品发布'),
    project(PROJECT_B, '品牌白皮书'),
  ]);
  await refreshCustomAgents();

  const uiStore = useUIStore();
  host = document.createElement('div');
  document.body.append(host);
  // 与全局弹窗入口一致：关闭即卸载。
  app = createApp(defineComponent({
    setup: () => () => (uiStore.settingsModalVisible ? h(SettingsModal) : null),
  }));
  app.use(pinia);
  app.mount(host);
});

afterEach(() => {
  app.unmount();
  host.remove();
});

describe('从别处打开“我的 Agent”', () => {
  it('带着项目打开时只列这个项目的 Agent；带着 Agent 打开时直接进它的编辑页', async () => {
    openCustomAgentsSettings({ projectId: PROJECT_A });
    await settle();
    expect(selectedTab()).toBe('custom-agents');
    expect(listText()).toContain('审稿');
    expect(listText()).not.toContain('周报');

    openCustomAgentsSettings({ projectId: PROJECT_B, agentId: 'agent-b' });
    await settle();
    expect(description()?.value).toBe('周报的说明');
  });

  it('当前项目没有自己的 Agent 时，能一步看到其他项目的', async () => {
    const PROJECT_EMPTY = 'project-empty';
    useWorkspaceProjectsStore().replaceProjects([
      project(PROJECT_A, '新品发布'),
      project(PROJECT_EMPTY, '默认项目'),
    ]);
    openCustomAgentsSettings({ projectId: PROJECT_EMPTY });
    await settle();
    expect(listText()).not.toContain('审稿');

    [...host.querySelectorAll('button')].find(item => item.textContent?.includes('查看全部项目'))?.click();
    await settle();
    expect(listText()).toContain('审稿');
    expect(listText()).toContain('周报');
  });

  it('设置已经开在别的页，或同一个 Agent 看过又翻走，再次打开都生效', async () => {
    useUIStore().openSettingsModal('appearance');
    await settle();
    openCustomAgentsSettings({ agentId: 'agent-a' });
    await settle();
    expect(description()?.value).toBe('审稿的说明');

    tab('appearance')?.click();
    await settle();
    expect(description()).toBeNull();

    openCustomAgentsSettings({ agentId: 'agent-a' });
    await settle();
    expect(selectedTab()).toBe('custom-agents');
    expect(description()?.value).toBe('审稿的说明');
  });

  it('正在改一个 Agent 时又要求打开另一个，先问；取消留在原处，放弃才换过去', async () => {
    openCustomAgentsSettings({ agentId: 'agent-a' });
    await settle();
    await editDescription('改了一半');

    openCustomAgentsSettings({ agentId: 'agent-b' });
    await settle();
    dialogButton('继续编辑').click();
    await settle();
    expect(description()?.value).toBe('改了一半');

    openCustomAgentsSettings({ agentId: 'agent-b' });
    await settle();
    dialogButton('放弃').click();
    await settle();
    expect(description()?.value).toBe('周报的说明');
  });
});

describe('离开有未保存修改的编辑页', () => {
  const leaveActions: readonly (readonly [string, () => Promise<void>])[] = [
    ['按 Escape', pressEscape],
    ['点遮罩', clickBackdrop],
    ['点关闭按钮', async () => { find<HTMLButtonElement>('.settings-modal-close')?.click(); await settle(); }],
  ];

  it.each(leaveActions)('%s：取消停在原处并保留修改，放弃才关闭设置', async (_name, leave) => {
    openCustomAgentsSettings({ agentId: 'agent-a' });
    await settle();
    await editDescription('改了一半');

    await leave();
    expect(useUIStore().settingsModalVisible).toBe(true);
    dialogButton('继续编辑').click();
    await settle();
    expect(description()?.value).toBe('改了一半');

    await leave();
    dialogButton('放弃').click();
    await settle();
    expect(useUIStore().settingsModalVisible).toBe(false);
    expect(agents.get('agent-a')?.definition.description).toBe('审稿的说明');
  });

  it('切到别的设置页同样先问；没有改动时关闭和切页都不多问', async () => {
    openCustomAgentsSettings({ agentId: 'agent-a' });
    await settle();
    await editDescription('改了一半');
    tab('appearance')?.click();
    await settle();
    expect(selectedTab()).toBe('custom-agents');
    dialogButton('放弃').click();
    await settle();
    expect(selectedTab()).toBe('appearance');

    openCustomAgentsSettings({ agentId: 'agent-a' });
    await settle();
    tab('appearance')?.click();
    await settle();
    expect(discardDialog()).toBeNull();
    expect(selectedTab()).toBe('appearance');

    openCustomAgentsSettings({ agentId: 'agent-a' });
    await settle();
    await pressEscape();
    expect(discardDialog()).toBeNull();
    expect(useUIStore().settingsModalVisible).toBe(false);
  });
});

describe('试聊', () => {
  const tryChat = async () => {
    find<HTMLButtonElement>('[data-testid="custom-agent-try-chat"]')?.click();
    await settle();
  };

  it('有改动时先保存，再关闭设置并打开由它接手的对话，中途不问是否放弃', async () => {
    openCustomAgentsSettings({ agentId: 'agent-a' });
    await settle();
    await editDescription('新的说明');
    await tryChat();
    expect(agents.get('agent-a')?.definition.description).toBe('新的说明');
    expect(discardDialog()).toBeNull();
    expect(useUIStore().settingsModalVisible).toBe(false);
    expect(openTryChat).toHaveBeenCalledExactlyOnceWith('agent-a');
  });

  it('没存上时留在编辑页，修改还在，也不打开对话', async () => {
    openCustomAgentsSettings({ agentId: 'agent-a' });
    await settle();
    await editDescription('新的说明');
    failNextUpdate = { status: 'failed', code: 'name_conflict', name: '审稿' };
    await tryChat();
    expect(useUIStore().settingsModalVisible).toBe(true);
    expect(description()?.value).toBe('新的说明');
    expect(openTryChat).not.toHaveBeenCalled();
  });
});
