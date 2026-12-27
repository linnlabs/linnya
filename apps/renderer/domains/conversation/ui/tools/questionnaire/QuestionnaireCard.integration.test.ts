// @vitest-environment jsdom
import { createPinia } from 'pinia';
import { createApp, h, nextTick } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearLocalizationRegistryForTest, registerMessageCatalogs } from '@app/localization';
import { CONVERSATION_MESSAGE_CATALOG } from '../../../definitions/conversationMessageCatalog';
import QuestionnaireCard from './QuestionnaireCard.vue';

const conclude = vi.hoisted(() => vi.fn(async () => undefined));

vi.mock('../../../assistantActions', () => ({
  useToolingFlowOrchestrator: () => ({ concludeAskQuestionsInteraction: conclude }),
}));

let cleanup: (() => void) | undefined;

/** 挂出一张正在等用户回答的提问，页面上另有一个输入框，代表对话以外的任何位置。 */
async function mountWaitingQuestion(): Promise<{ answer: HTMLTextAreaElement; elsewhere: HTMLInputElement }> {
  const elsewhere = document.createElement('input');
  const host = document.createElement('div');
  document.body.append(elsewhere, host);
  const app = createApp(() => h(QuestionnaireCard, {
    presentation: {
      uiKey: 'ask',
      status: 'loading',
      phase: 'update',
      data: {
        toolCallId: 'call_1',
        toolName: 'ask',
        interaction: { type: 'active' },
        questionnaire: {
          kind: 'canonical',
          data: {
            questionnaireId: 'qn_1',
            allowSkip: true,
            submitLabel: '提交',
            questions: [{ id: 'q_1', type: 'text', question: '面向哪些读者？', required: true }],
          },
        },
      },
    },
  }));
  app.use(createPinia());
  app.mount(host);
  cleanup = () => {
    app.unmount();
    host.remove();
    elsewhere.remove();
  };
  await nextTick();
  const answer = host.querySelector('textarea');
  if (!answer) throw new Error('没有渲染出回答输入框');
  return { answer, elsewhere };
}

async function writeAnswer(answer: HTMLTextAreaElement, text: string): Promise<void> {
  answer.value = text;
  answer.dispatchEvent(new Event('input', { bubbles: true }));
  await nextTick();
}

function press(target: HTMLElement, init: KeyboardEventInit): void {
  target.focus();
  target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
}

beforeEach(() => {
  conclude.mockClear();
  clearLocalizationRegistryForTest();
  registerMessageCatalogs(CONVERSATION_MESSAGE_CATALOG);
});

afterEach(() => {
  cleanup?.();
  cleanup = undefined;
});

describe('等待回答的提问', () => {
  it('在页面别处按 Esc 或 ⌘Enter，不会替用户跳过或提交', async () => {
    const { answer, elsewhere } = await mountWaitingQuestion();
    await writeAnswer(answer, '写了一半的回答');

    press(elsewhere, { key: 'Escape' });
    press(elsewhere, { key: 'Enter', metaKey: true });

    expect(conclude).not.toHaveBeenCalled();
  });

  it('在卡片里写回答时，取消拼音候选不算跳过，写完可以直接提交', async () => {
    const { answer } = await mountWaitingQuestion();
    await writeAnswer(answer, '高中生');

    press(answer, { key: 'Escape', isComposing: true });
    expect(conclude).not.toHaveBeenCalled();

    press(answer, { key: 'Enter', metaKey: true });
    expect(conclude).toHaveBeenCalledTimes(1);
    expect(conclude).toHaveBeenCalledWith(expect.objectContaining({
      isSkipped: false,
      observation: expect.stringContaining('高中生'),
    }));
  });

  it('焦点在卡片里时按 Esc 跳过', async () => {
    const { answer } = await mountWaitingQuestion();

    press(answer, { key: 'Escape' });

    expect(conclude).toHaveBeenCalledTimes(1);
    expect(conclude).toHaveBeenCalledWith(expect.objectContaining({ isSkipped: true }));
  });
});
