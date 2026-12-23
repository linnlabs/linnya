// @vitest-environment jsdom
import { createApp, defineComponent, h, nextTick, reactive, ref } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearLocalizationRegistryForTest, registerMessageCatalogs } from '@app/localization';
import type { MentionedAgent } from '@app/schemas';
import { useNavigationScope } from '@/app/navigation';
import { CONVERSATION_MESSAGE_CATALOG } from '../definitions/conversationMessageCatalog';
import { clearConversationReferenceKindsForTest } from '../features/composer-references';
import ConversationChatSurface from './ConversationChatSurface.vue';

vi.mock('../assistantActions', () => ({ cancelAssistantActivity: vi.fn() }));

const boundary = vi.hoisted(() => ({ send: vi.fn(), legacyError: vi.fn(), setInputText: vi.fn() }));
const input = reactive({ conversationId: null as string | null, text: 'KEEP-DRAFT', mentionedAgents: [] as readonly MentionedAgent[], loading: false });

// 保留真实输入/TipTap、引用 provider、notice 持久草稿及 Surface 出口；只替换外围能力。
vi.mock('../store/assistantStore', () => ({ useAssistantStore: () => ({
  get activeConversationId() { return input.conversationId; },
  get selectedConversationId() { return input.conversationId; },
  get inputText() { return input.text; },
  get inputMentionedAgents() { return input.mentionedAgents; },
  get composerDraftOwner() { return input.conversationId ?? 'draft'; },
  setInputText: (text: string) => { boundary.setInputText(text); input.text = text; },
  setInputDraft: (draft: { readonly text: string; readonly mentionedAgents?: readonly MentionedAgent[] }) => {
    input.text = draft.text;
    input.mentionedAgents = draft.mentionedAgents ?? [];
  },
  activeConversation: null, activeMessages: [], isBusy: false, get isLoading() { return input.loading; },
  isStreaming: false, isTimelineCollapsed: false, setError: boundary.legacyError,
}) }));
vi.mock('../store/conversationContentPhaseSelector', () => ({
  useConversationContentPhaseSelector: () => ref('draft'),
}));
vi.mock('../services/orchestration/chatFlowOrchestrator', () => ({
  useChatFlowOrchestrator: () => ({ sendChatMessage: boundary.send }),
}));
vi.mock('@/domains/model-configuration', () => ({
  modelAcceptsUserImageInput: () => true, shouldPromptForModelSetup: () => false,
  useModelCatalogReadModel: () => ({ models: ref([]), activeOperation: ref(null) }),
  useModelPickerReadModel: () => ({ snapshot: ref(null) }),
  useModelPurposeBindings: () => ({ effectivePrimaryModelId: ref(null) }),
}));
vi.mock('../features/model-selection/orchestration/useConversationModelSelection', () => ({
  useConversationModelSelection: () => ({ primaryModelValue: ref(null), modelSelectOptions: ref([]), selectPrimaryModelMenuValue: vi.fn() }),
}));
vi.mock('@/app/plugins/composables', () => ({ useConversationAgentChoices: () => ref([]) }));
vi.mock('../features/interactive-run', async () => ({
  ...await import('../features/interactive-run/functions/resolveComposerRunControl'),
  isInteractiveRunBusy: (await import('../features/interactive-run/functions/interactiveRunTransitions'))
    .isInteractiveRunBusy,
  useDetachedInteractiveRunObservation: vi.fn(),
  useInteractiveRunStore: () => ({ snapshotFor: () => undefined }),
}));
vi.mock('../features/client-notices/orchestration/clientNoticeApi', () => ({
  sendClientNotice: vi.fn(async () => { throw new Error('offline'); }),
}));
vi.mock('./AiAssistantInput/AiAssistantInputFooter.vue', () => ({
  default: defineComponent({
    props: { isPrimaryActionDisabled: Boolean }, emits: ['submit'],
    setup: (props, { emit }) => () => h('button', {
      class: 'test-send', disabled: props.isPrimaryActionDisabled, onClick: () => emit('submit'),
    }, '发送'),
  }),
}));
vi.mock('./ConversationHost.vue', () => ({ default: defineComponent({ render: () => h('div') }) }));

let unmount: (() => void) | undefined;
function mountComposer() {
  const pinia = createPinia();
  setActivePinia(pinia);
  useNavigationScope().startDraft({ kind: 'project', projectId: 'project-B' });
  const container = document.createElement('div');
  document.body.append(container);
  const app = createApp(ConversationChatSurface, { emptyHeading: 'Linnya' });
  app.use(pinia);
  app.mount(container);
  unmount = () => { app.unmount(); container.remove(); };
  return container;
}
async function settle(): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, 0));
  await nextTick();
}
function editorElement(container: HTMLElement): HTMLElement {
  const element = container.querySelector('.ai-assistant-tiptap-editor');
  if (!(element instanceof HTMLElement)) throw new Error('Missing composer editor');
  return element;
}
beforeEach(() => {
  localStorage.clear();
  boundary.send.mockReset(); boundary.legacyError.mockReset(); boundary.setInputText.mockReset();
  input.conversationId = null; input.text = 'KEEP-DRAFT'; input.mentionedAgents = []; input.mentionedAgents = []; input.loading = false;
  registerMessageCatalogs(CONVERSATION_MESSAGE_CATALOG);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
});
afterEach(() => {
  unmount?.(); unmount = undefined;
  clearConversationReferenceKindsForTest(); clearLocalizationRegistryForTest();
  vi.unstubAllGlobals(); vi.restoreAllMocks();
});

describe('composer editability changes through the real composer', () => {
  it('mounting with a draft does not write the draft back to the store', async () => {
    const container = mountComposer();
    await settle();
    expect(editorElement(container).textContent).toBe('KEEP-DRAFT');
    expect(boundary.setInputText).not.toHaveBeenCalled();
  });

  it('keeps the draft and does not save it again when a run disables and re-enables the input', async () => {
    const container = mountComposer();
    await settle();

    // 一轮回复开始：输入框被禁用，真正不可编辑，草稿原样保留。
    input.loading = true;
    await settle();
    expect(editorElement(container).getAttribute('contenteditable')).toBe('false');
    expect(editorElement(container).textContent).toBe('KEEP-DRAFT');

    // 回复结束：恢复可编辑，草稿仍在。
    input.loading = false;
    await settle();
    expect(editorElement(container).getAttribute('contenteditable')).toBe('true');
    expect(editorElement(container).textContent).toBe('KEEP-DRAFT');
    expect(input.text).toBe('KEEP-DRAFT');
    // 切换可编辑状态不是正文变化：不能触发草稿保存（也就不会通知输入扩展重新解析正文）。
    expect(boundary.setInputText).not.toHaveBeenCalled();
  });
});
