import { onBeforeUnmount, ref, shallowRef } from 'vue';
import type { QuestionnaireAnswers } from '@app/schemas';
import type { WorkbenchQuestionDetail } from '@app/schemas/workbench';
import { errorToString } from '@linnya/foundation';
import {
  answerWorkbenchQuestion,
  isWorkbenchConflictError,
  readWorkbenchQuestion,
  refreshWorkbench,
  useWorkbenchViewStore,
} from '@/domains/workbench';

export type QuestionSubmitOutcome =
  | { readonly outcome: 'ok' }
  | { readonly outcome: 'conflict' }
  | { readonly outcome: 'error'; readonly reason: string };

/** 按 runId 读取问卷全文并负责提交/跳过与 409 冲突重读。 */
export function useWorkbenchQuestionDetail(needKey: string, runId: string) {
  const view = useWorkbenchViewStore();
  const detail = shallowRef<WorkbenchQuestionDetail | null>(null);
  const readFailed = ref(false);
  const loading = ref(true);
  let activeController: AbortController | null = null;

  function abortInFlight(): void {
    activeController?.abort();
    activeController = null;
  }

  onBeforeUnmount(abortInFlight);

  async function read(): Promise<void> {
    abortInFlight();
    const controller = new AbortController();
    activeController = controller;
    loading.value = true;
    readFailed.value = false;
    try {
      const loaded = await readWorkbenchQuestion(runId, controller.signal);
      if (controller.signal.aborted) return;
      detail.value = loaded;
    } catch (error: unknown) {
      if (controller.signal.aborted) return;
      if (isWorkbenchConflictError(error)) {
        void refreshWorkbench();
        return;
      }
      readFailed.value = true;
      console.warn('[workbench] 读取提问全文失败', { runId, error });
    } finally {
      if (activeController === controller) {
        loading.value = false;
      }
    }
  }

  async function submitAnswers(answers: QuestionnaireAnswers | null): Promise<QuestionSubmitOutcome> {
    const current = detail.value;
    if (!current) {
      return { outcome: 'error', reason: 'missing question detail' };
    }
    try {
      await answerWorkbenchQuestion(runId, {
        interaction_id: current.interaction_id,
        answers,
      });
      view.clearQuestionDraft(needKey);
      return { outcome: 'ok' };
    } catch (error: unknown) {
      if (isWorkbenchConflictError(error)) {
        await Promise.all([read(), refreshWorkbench()]);
        return { outcome: 'conflict' };
      }
      return { outcome: 'error', reason: errorToString(error) };
    }
  }

  void read();

  return {
    detail,
    loading,
    readFailed,
    read,
    submitAnswers,
    readDraft: () => view.readQuestionDraft(needKey),
    writeDraft: (draft: QuestionnaireAnswers) => view.writeQuestionDraft(needKey, draft),
  };
}
