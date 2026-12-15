import { ref } from 'vue';
import { storeToRefs } from 'pinia';
import { useLocalization } from '@app/localization';
import { requireRendererAiInvocationPort } from '@plugin/renderer/aiInvocationPort';
import { slidesApi } from '../../../services/slidesApi';
import { resolveSlidesBackendFailureMessage } from '../../../shared/backendFailureMessages';
import { readFailureDetail } from '../../../shared/failureDetail';
import { warnSlides } from '../../../shared/diagnosticLogging';
import { useSlidesStore } from '../../documentRuntime';
import {
  buildSlidesElementAiEditContext,
  buildSlidesElementAiEditSourceTargets,
} from '../functions/elementAiEditContext';
import type { SlidesElementAiEditSubmitPayload } from '../definitions/elementAiEditTypes';
import { ELEMENT_AI_EDIT_FALLBACKS } from '../definitions/elementAiEditMessages';

export function useSlidesElementAiEditWorkflow() {
  const slidesStore = useSlidesStore();
  const aiInvocationPort = requireRendererAiInvocationPort();
  const { currentDeckId } = storeToRefs(slidesStore);
  const isSubmitting = ref(false);
  const localization = useLocalization();
  const message = (key: keyof typeof ELEMENT_AI_EDIT_FALLBACKS): string =>
    localization.message(key, ELEMENT_AI_EDIT_FALLBACKS[key]);

  async function submitElementAiEdit(payload: SlidesElementAiEditSubmitPayload): Promise<boolean> {
    if (isSubmitting.value) {
      return false;
    }

    const presentationId = currentDeckId.value;
    if (!presentationId) {
      setWorkflowError(message('slides.elementAiEdit.error.noDocument'));
      return false;
    }
    if (payload.targets.length === 0) {
      setWorkflowError(message('slides.elementAiEdit.error.noTarget'));
      return false;
    }

    isSubmitting.value = true;
    try {
      const conversation = await aiInvocationPort.ensureConversation({
        agentChoiceId: 'ppt',
      });
      if (!conversation?.conversationId) {
        setWorkflowError(message('slides.elementAiEdit.error.noConversation'));
        return false;
      }

      const sourceSlices = await slidesApi.readSourceSlicesForAiEdit({
        nodeId: presentationId,
        conversationId: conversation.conversationId,
        targets: buildSlidesElementAiEditSourceTargets(payload),
      });
      if (sourceSlices.sourceOrigin === 'draft' || sourceSlices.draftStatus) {
        setWorkflowError(message('slides.elementAiEdit.error.draftPresent'));
        return false;
      }

      const context = buildSlidesElementAiEditContext({
        presentationId,
        payload,
        sourceSlices,
      });

      return await aiInvocationPort.sendMessage({
        prompt: context.visiblePrompt,
        enableTools: true,
        conversationId: conversation.conversationId,
        fences: [context.selectedSlidesElementFence],
        userQuote: context.userQuote,
      });
    } catch (error) {
      // 读取源码或发送消息的原文不随界面语言切换：优先显示后台稳定说明键，否则给通用说明，原文进诊断日志。
      warnSlides('ElementAiEdit', 'send failed', { detail: readFailureDetail(error) });
      setWorkflowError(
        resolveSlidesBackendFailureMessage(error, localization.message)
          ?? message('slides.elementAiEdit.error.sendFailed'),
      );
      return false;
    } finally {
      isSubmitting.value = false;
    }
  }

  function setWorkflowError(reason: string): void {
    aiInvocationPort.reportError(reason);
  }

  return {
    isSubmitting,
    submitElementAiEdit,
  };
}
