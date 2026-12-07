import type { IpcRenderer } from 'electron';
import { GENERATION_BEGIN_CHANNEL, GENERATION_DECIDE_CHANNEL, GenerationReplySchema, type GenerationDecision, type GenerationPrompt } from '@app/schemas';

type Present = (prompt: GenerationPrompt, confirmUserAction: () => boolean) => Promise<GenerationDecision['answer']>;

/** 原始确认身份只在隔离世界和 Host 之间传递。插件只能请求显示确认。 */
export function buildGenerationPreloadApi(ipc: Pick<IpcRenderer, 'invoke'>, inUserAction: () => boolean) {
  let present: Present | undefined;
  return {
    installGenerationConfirmation(handler: Present) {
      if (present) throw new Error('generation_confirmation_already_installed');
      present = handler;
    },
    async invokePluginGeneration(pluginId: string, channel: string, payload: unknown) {
      if (!inUserAction() || !present) return { success: false, error: 'user_interface_required' };
      const reply = GenerationReplySchema.parse(await ipc.invoke(GENERATION_BEGIN_CHANNEL, { pluginId, channel, payload }));
      if (reply.stage === 'result') return reply.value;
      let answer: GenerationDecision['answer'];
      let userConfirmed = false;
      const confirmUserAction = () => (userConfirmed = inUserAction() === true);
      try { answer = await present(reply.prompt, confirmUserAction); }
      catch (error) {
        // 展示失败也结算待处理请求，后端无需持有超时或轮询任务。
        await ipc.invoke(GENERATION_DECIDE_CHANNEL, { id: reply.id, answer: null });
        throw error;
      }
      const result = GenerationReplySchema.parse(await ipc.invoke(GENERATION_DECIDE_CHANNEL, { id: reply.id, answer: userConfirmed ? answer : null }));
      if (result.stage !== 'result') throw new Error('invalid_generation_reply');
      return result.value;
    },
  };
}
