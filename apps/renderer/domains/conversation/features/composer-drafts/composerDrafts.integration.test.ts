import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { computed, effectScope, ref } from 'vue';
import type { ConversationImageDraftStageResponse } from '@app/schemas';
import { useNavigationScope } from '@/app/navigation';
import { prepareConversationDeletionCommit } from '../../history/orchestration/commitConversationDeletion';
import { ensureMaterializedConversation } from '../../services/orchestration/ensureMaterializedConversation';
import { startDraftConversation } from '../../services/orchestration/startDraftConversation';
import { useAssistantStore } from '../../store/assistantStore';
import { useConversationState } from '../../store/conversationState';
import { useComposerReferences } from '../composer-references';
import { useComposerSubmit } from '../composer-submit';
import { assignComposerDraftToConversation } from './index';
import type { useConversationImageAttachmentDrafts as useImageDrafts } from '../image-attachments';

const imageApi = vi.hoisted(() => ({
  uploads: new Map<string, (staged: ConversationImageDraftStageResponse) => void>(),
  releaseDraft: vi.fn(async (_draftId: string) => undefined),
}));
vi.mock('../image-attachments/orchestration/conversationImageAttachmentApi', () => ({
  conversationImageAttachmentApi: {
    stageFile: (file: File) => new Promise(resolve => { imageApi.uploads.set(file.name, resolve); }),
    releaseDraft: imageApi.releaseDraft,
  },
}));

const PROJECT = { kind: 'project', projectId: 'project-a' } as const;

async function finishUpload(fileName: string): Promise<void> {
  imageApi.uploads.get(fileName)?.({
    draft: { draftId: `draft:${fileName}`, kind: 'image', fileName },
    mediaType: 'image/png', byteLength: 4, width: 2, height: 2, sha256: 'a'.repeat(64),
  });
  await new Promise(resolve => setTimeout(resolve));
}

describe('输入框草稿跟着所属的对话走', () => {
  let images: ReturnType<typeof useImageDrafts>;
  const revoked: string[] = [];

  beforeEach(async () => {
    setActivePinia(createPinia());
    imageApi.uploads.clear();
    imageApi.releaseDraft.mockClear();
    revoked.length = 0;
    vi.stubGlobal('URL', Object.assign(Object.create(URL), {
      createObjectURL: (file: File) => `blob:${file.name}`,
      revokeObjectURL: (url: string) => { revoked.push(url); },
    }));
    const { useConversationImageAttachmentDrafts } = await import('../image-attachments');
    images = useConversationImageAttachmentDrafts();
    const state = useConversationState();
    state.createConversation({ id: 'a', title: 'A' });
    state.createConversation({ id: 'b', title: 'B' });
  });
  afterEach(() => {
    images.controller.clear();
    vi.unstubAllGlobals();
  });

  const open = (id: string) => useConversationState().setActiveConversation(id);
  const write = (text: string) => {
    useAssistantStore().setInputText(text);
    useComposerReferences().addReference({ pluginId: 'fixture', kind: 'selection', text: `${text}的引用` });
    images.controller.stageFiles([new File([new Uint8Array(4)], `${text}.png`, { type: 'image/png' })]);
  };
  const read = () => ({
    text: useAssistantStore().inputText,
    references: useComposerReferences().references.value.map(reference => reference.text),
    images: images.items.value.map(item => `${item.fileName}:${item.status}`),
  });
  const EMPTY = { text: '', references: [], images: [] };

  it('切到另一段对话看到它自己的草稿，切回来原样还在；途中上传完成的图片落回原对话', async () => {
    open('a');
    write('甲');
    open('b');
    expect(read()).toEqual(EMPTY);
    write('乙');
    await finishUpload('甲.png');
    expect(read()).toEqual({ text: '乙', references: ['乙的引用'], images: ['乙.png:uploading'] });
    open('a');
    expect(read()).toEqual({ text: '甲', references: ['甲的引用'], images: ['甲.png:ready'] });
    expect(revoked).toEqual([]);
  });

  it('新对话写到一半去看别的对话，再开新对话能接着写；每个项目各有一份', () => {
    startDraftConversation(PROJECT);
    write('项目草稿');
    startDraftConversation({ kind: 'linnya-assistant' });
    expect(read()).toEqual(EMPTY);
    open('a');
    startDraftConversation(PROJECT);
    expect(read().text).toBe('项目草稿');
    expect(read().images).toEqual(['项目草稿.png:uploading']);
  });

  it('新对话先选了 Agent 再写，没发出就去看别的对话，再开新对话仍能接着写', () => {
    startDraftConversation(PROJECT);
    write('选 Agent 前');
    ensureMaterializedConversation(useAssistantStore(), useNavigationScope());
    expect(read().text).toBe('选 Agent 前');
    useAssistantStore().setInputText('选 Agent 后接着写');
    open('a');
    expect(read()).toEqual(EMPTY);
    startDraftConversation(PROJECT);
    expect(read()).toEqual({ text: '选 Agent 后接着写', references: ['选 Agent 前的引用'], images: ['选 Agent 前.png:uploading'] });
  });

  it('第一条消息提交后，草稿留在这段对话里，下一个新对话是空的；发出后只清发出的那一份', async () => {
    startDraftConversation(PROJECT);
    write('第一句');
    const created = ensureMaterializedConversation(useAssistantStore(), useNavigationScope());
    if (!created) throw new Error('没有创建对话');
    await finishUpload('第一句.png');
    assignComposerDraftToConversation(created.id);
    expect(read()).toEqual({ text: '第一句', references: ['第一句的引用'], images: ['第一句.png:ready'] });

    startDraftConversation(PROJECT);
    expect(read()).toEqual(EMPTY);
    write('下一句');
    images.acceptCommittedDraft(created.id);
    expect(read().images).toEqual(['下一句.png:uploading']);
    expect(revoked).toEqual(['blob:第一句.png']);
    // 已提交的图片由 Host 接管，不能再释放。
    expect(imageApi.releaseDraft).not.toHaveBeenCalled();
  });

  it('删除对话时丢掉它的草稿并释放图片，别的对话不受影响', async () => {
    open('a');
    write('甲');
    await finishUpload('甲.png');
    open('b');
    write('乙');
    prepareConversationDeletionCommit({ conversationId: 'a', scope: { kind: 'linnya-assistant' } })();
    expect(read().text).toBe('乙');
    expect(revoked).toEqual(['blob:甲.png']);
    expect(imageApi.releaseDraft).toHaveBeenCalledExactlyOnceWith('draft:甲.png');
    open('a');
    expect(read()).toEqual(EMPTY);
  });

  it('插话失败时已经切走，正文放回发起插话的对话', async () => {
    open('a');
    const assistantStore = useAssistantStore();
    assistantStore.setInputText('插一句');
    let fail: (error: Error) => void = () => {};
    const scope = effectScope();
    const submit = scope.run(() => useComposerSubmit({
      chatFlow: { sendChatMessage: async () => true },
      runSteering: {
        items: computed(() => []),
        submit: () => new Promise((_resolve, reject) => { fail = reject; }),
        withdraw: async () => 'withdrawn', edit: async () => {}, interrupt: async () => {},
      },
      composerReferences: useComposerReferences(),
      imageDraftItems: images.items,
      activeInputExtension: ref(null),
      readPlainText: () => assistantStore.inputText,
      readMentionedAgents: () => assistantStore.inputMentionedAgents,
      beforeSend: () => true,
      clearComposerDraft: () => assistantStore.setInputText(''),
      isSubmissionStarting: ref(false), isSteerMode: ref(true), canSend: ref(true),
      primaryAction: ref('send' as const), isPrimaryActionDisabled: ref(false),
    }));
    if (!submit) throw new Error('useComposerSubmit 未创建');
    const submitting = submit.handleSubmit();
    open('b');
    assistantStore.setInputText('正在写乙');
    fail(new Error('网络断开'));
    await submitting;
    expect(assistantStore.inputText).toBe('正在写乙');
    open('a');
    expect(assistantStore.inputText).toBe('插一句');
    scope.stop();
  });

  it('发送/插话失败放回原对话时，草稿里的 @ Agent 名单一起保留', async () => {
    open('a');
    const assistantStore = useAssistantStore();
    assistantStore.setInputDraft({
      text: '@审稿 帮我看第二段',
      mentionedAgents: [{ agent_id: 'custom:review', name: '审稿' }],
    });
    let fail: (error: Error) => void = () => {};
    const scope = effectScope();
    const submit = scope.run(() => useComposerSubmit({
      chatFlow: { sendChatMessage: async () => true },
      runSteering: {
        items: computed(() => []),
        submit: () => new Promise((_resolve, reject) => { fail = reject; }),
        withdraw: async () => 'withdrawn', edit: async () => {}, interrupt: async () => {},
      },
      composerReferences: useComposerReferences(),
      imageDraftItems: images.items,
      activeInputExtension: ref(null),
      readPlainText: () => assistantStore.inputText,
      readMentionedAgents: () => assistantStore.inputMentionedAgents,
      beforeSend: () => true,
      clearComposerDraft: () => assistantStore.setInputDraft({ text: '', mentionedAgents: [] }),
      isSubmissionStarting: ref(false), isSteerMode: ref(true), canSend: ref(true),
      primaryAction: ref('send' as const), isPrimaryActionDisabled: ref(false),
    }));
    if (!submit) throw new Error('useComposerSubmit 未创建');
    const submitting = submit.handleSubmit();
    open('b');
    fail(new Error('网络断开'));
    await submitting;
    open('a');
    expect(assistantStore.inputText).toBe('@审稿 帮我看第二段');
    expect(assistantStore.inputMentionedAgents).toEqual([{ agent_id: 'custom:review', name: '审稿' }]);
    scope.stop();
  });
});
