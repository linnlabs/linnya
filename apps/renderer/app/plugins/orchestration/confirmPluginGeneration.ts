import { watch } from 'vue';
import type { GenerationPrompt } from '@app/schemas';
import { confirm, confirmDialogState } from '@/shared/composables/confirmDialog';
import { loadModelCatalog, readEffectiveModelPurposeBinding } from '@/domains/model-configuration';
import { resolveCurrentPluginContributionMessage as message } from '../functions/resolveCurrentPluginContributionMessage';

export function installGenerationConfirmation(bridge: Pick<Window['electronAPI'], 'installGenerationConfirmation'>) {
  let tail = Promise.resolve();
  async function present(prompt: GenerationPrompt, confirmUserAction: () => boolean) {
    // 其他业务也用同一个模态框，等它的 resolver 释放之后再显示本次请求。
    while (confirmDialogState.visible) await new Promise<void>(resolve => {
      const stop = watch(() => confirmDialogState.visible, visible => { if (!visible) { stop(); resolve(); } });
    });
    const accepted = await confirm({ canConfirm: confirmUserAction, title: message('plugins.generation.title'),
      message: message(prompt.kind === 'image' ? 'plugins.generation.image' : 'plugins.generation.text', { ...prompt }),
      confirmText: message('plugins.generation.start'), cancelText: message('plugins.generation.cancel') });
    if (!accepted) return null;
    // 冷启动的空快照也可能表示模型配置还在加载，读取正式目录后再判定用途缺失。
    await loadModelCatalog();
    return { modelId: readEffectiveModelPurposeBinding(prompt.kind === 'image' ? 'image_generation' : 'primary') };
  }
  bridge.installGenerationConfirmation((prompt, confirmUserAction) => {
    const result = tail.then(() => present(prompt, confirmUserAction));
    tail = result.then(() => undefined, () => undefined);
    return result;
  });
}
