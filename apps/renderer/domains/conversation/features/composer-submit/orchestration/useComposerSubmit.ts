import { onBeforeUnmount, watch, type Ref } from 'vue';
import type { MentionedAgent } from '@app/schemas';
import { useNavigationScope } from '@/app/navigation';
import { useConversationProjectionActions } from '@/domains/conversation/projectionActions';
import { buildUserQuotePayloadFromConversationReferences } from '../../../functions/conversationReferences';
import { useAssistantStore } from '../../../store/assistantStore';
import { currentClientNoticeDraftKey } from '../../client-notices';
import { prepareComposerReferencesForSubmit, type useComposerReferences } from '../../composer-references';
import {
  createConversationImageDraftSubmissionSnapshot,
  type useConversationImageAttachmentDrafts,
} from '../../image-attachments';
import {
  executeConversationInputExtensionSubmit,
  type ConversationInputExtensionSubmitPayload,
  type HostConversationInputExtension,
} from '../../input-extensions';
import { continueInteractiveRun, pauseInteractiveRun, type resolveComposerRunControl } from '../../interactive-run';
import type { useRunSteering } from '../../run-steering/orchestration/useRunSteering';
import type { useChatFlowOrchestrator } from '../../../services/orchestration/chatFlowOrchestrator';

/**
 * 输入框的“主按钮 / 回车”动作：暂停与继续运行、运行中发出插话、发送新消息或交给输入扩展。
 * 发送前先快照扩展与引用，再准备引用正文；准备期间用户换了对话、项目或引用就放弃这次发送。
 */
export function useComposerSubmit(input: {
  readonly chatFlow: Pick<ReturnType<typeof useChatFlowOrchestrator>, 'sendChatMessage'>;
  readonly runSteering: ReturnType<typeof useRunSteering>;
  readonly composerReferences: ReturnType<typeof useComposerReferences>;
  readonly imageDraftItems: ReturnType<typeof useConversationImageAttachmentDrafts>['items'];
  readonly activeInputExtension: Readonly<Ref<HostConversationInputExtension | null>>;
  /** 编辑器里当前可发送的纯文本（保留换行）。 */
  readonly readPlainText: () => string;
  /** 编辑器里当前按出现顺序去重后的 @ Agent 名单。 */
  readonly readMentionedAgents?: () => readonly MentionedAgent[];
  /** 发送新消息前的业务门禁（如接手 Agent 已删除或固定模型不可用）；返回 false 时已提示并拦下发送。 */
  readonly beforeSend?: () => boolean;
  readonly clearComposerDraft: () => void;
  /** 点击发送后立即为 true，直到消息提交或这次发送放弃；草稿在此期间被冻结。 */
  readonly isSubmissionStarting: Ref<boolean>;
  readonly isSteerMode: Readonly<Ref<boolean>>;
  readonly canSend: Readonly<Ref<boolean>>;
  readonly primaryAction: Readonly<Ref<ReturnType<typeof resolveComposerRunControl>['action']>>;
  readonly isPrimaryActionDisabled: Readonly<Ref<boolean>>;
}) {
  const {
    chatFlow,
    runSteering,
    composerReferences,
    imageDraftItems,
    activeInputExtension,
    isSubmissionStarting,
  } = input;
  const assistantStore = useAssistantStore();
  const navigationScope = useNavigationScope();
  let referencePreparation: AbortController | undefined;

  const handleSubmit = async () => {
    if (input.isPrimaryActionDisabled.value) return;
    const conversationId = assistantStore.activeConversationId;
    if (input.primaryAction.value === 'pause' || input.primaryAction.value === 'resume') {
      if (!conversationId) return;
      try {
        if (input.primaryAction.value === 'pause') await pauseInteractiveRun(conversationId);
        else await continueInteractiveRun(conversationId, useConversationProjectionActions());
      } catch (error) {
        console.error('[AiAssistantInput] 运行控制失败:', error);
      }
      return;
    }

    if (!input.canSend.value) return;
    if (input.isSteerMode.value) {
      // 运行中：发出的是插话，等这一批工具做完后交给正在运行的这次回复。
      // 草稿里已有的 @ 标签按 `@名字` 普通文字发出去；失败放回时恢复原草稿的标签。
      const steerText = input.readPlainText().replace(/\r\n/g, '\n').trimEnd();
      if (steerText.trim().length === 0) return;
      const steerMentions = [...(input.readMentionedAgents?.() ?? [])];
      const draftOwner = assistantStore.composerDraftOwner;
      input.clearComposerDraft();
      try {
        await runSteering.submit(steerText);
      } catch (error) {
        console.error('[AiAssistantInput] 插话失败:', error);
        // 等待期间可能已经切到别的对话，放回发起插话的那一份。
        if (typeof assistantStore.setInputDraft === 'function') {
          assistantStore.setInputDraft({ text: steerText, mentionedAgents: steerMentions }, draftOwner);
        } else {
          assistantStore.setInputText(steerText, draftOwner);
        }
      }
      return;
    }
    if (input.beforeSend && !input.beforeSend()) return;
    // 发送点击后立即冻结草稿；后续历史尾窗和文档上下文读取都可能异步等待。
    isSubmissionStarting.value = true;

    // 从编辑器读取当前文本，确保换行按 '\n' 保留；只做 Windows 换行归一化
    const rawText = input.readPlainText();
    const normalizedText = rawText.replace(/\r\n/g, '\n');
    const message = normalizedText.trimEnd();
    const mentionedAgents = [...(input.readMentionedAgents?.() ?? [])];
    const imageSubmission = createConversationImageDraftSubmissionSnapshot(imageDraftItems.value);

    // 在清空之前快照当前扩展与引用，确保结构化 userQuote 不因清空 composer 丢失。
    const extensionSnapshot = activeInputExtension.value;
    const conversationReferencesSnapshot = [...composerReferences.references.value];
    const projectId = navigationScope.currentProjectId;
    const preparation = new AbortController();
    referencePreparation = preparation;
    try {
      const preparedReferences = await prepareComposerReferencesForSubmit({
        references: conversationReferencesSnapshot,
        conversationId, projectId,
        signal: preparation.signal,
        isCurrent: () => assistantStore.activeConversationId === conversationId
          && navigationScope.currentProjectId === projectId
          && activeInputExtension.value === extensionSnapshot
          && composerReferences.references.value.length === conversationReferencesSnapshot.length
          && composerReferences.references.value.every((reference, index) => reference.id === conversationReferencesSnapshot[index]?.id),
      });
      if (preparedReferences === null) return;
      const userQuotePayload = buildUserQuotePayloadFromConversationReferences(preparedReferences);
      const extensionSubmitPayload: ConversationInputExtensionSubmitPayload = {
        text: message,
        references: preparedReferences,
      };
      if (extensionSnapshot) {
        await executeConversationInputExtensionSubmit({
          extension: extensionSnapshot,
          payload: extensionSubmitPayload,
          clearDraftAfterStart: () => input.clearComposerDraft(),
        });
      } else {
        await chatFlow.sendChatMessage(
          {
            text: message,
            ...(userQuotePayload ? { userQuote: userQuotePayload } : {}),
            ...(mentionedAgents.length > 0 ? { mentionedAgents } : {}),
          },
          {},
          imageSubmission
        );
      }
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') return;
      assistantStore.setError(error instanceof Error ? error.message : String(error));
      console.error('[AiAssistantInput] 发送消息失败:', error);
    } finally {
      if (referencePreparation === preparation) referencePreparation = undefined;
      isSubmissionStarting.value = false;
    }
  };

  async function handleSteerEdit(inputId: string): Promise<void> {
    try {
      await runSteering.edit(inputId);
    } catch (error) {
      console.error('[AiAssistantInput] 编辑插话失败:', error);
    }
  }

  async function handleSteerWithdraw(inputId: string): Promise<void> {
    try {
      await runSteering.withdraw(inputId);
    } catch (error) {
      console.error('[AiAssistantInput] 撤回插话失败:', error);
    }
  }

  async function handleSteerInterrupt(): Promise<void> {
    try {
      await runSteering.interrupt();
    } catch (error) {
      console.error('[AiAssistantInput] 立即打断失败:', error);
    }
  }

  // 换对话或草稿归属变化时，正在准备的引用不再属于当前输入，放弃这次发送。
  watch(
    () => [assistantStore.activeConversationId, currentClientNoticeDraftKey()],
    () => referencePreparation?.abort(),
  );
  onBeforeUnmount(() => referencePreparation?.abort());

  return { handleSubmit, handleSteerEdit, handleSteerWithdraw, handleSteerInterrupt };
}
