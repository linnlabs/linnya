import type { ModelPickerSnapshot } from '@app/schemas/model-picker';

/**
 * 没有供应商、也没有自定义的对话模型时，输入框才提示去配置。
 * 图片生成、嵌入等模型在各自的页里单独添加，有了它们也不能对话，不算已经配好。
 * snapshot 尚未加载时保持原输入区，避免初始化过程里闪烁或误阻塞。
 */
export function shouldPromptForModelSetup(
  snapshot: ModelPickerSnapshot | null,
  inputDisabled: boolean
): boolean {
  if (!snapshot || inputDisabled) return false;
  return (
    snapshot.providers.length === 0 &&
    !snapshot.custom_models.some(model => model.capabilities.includes('chat'))
  );
}
