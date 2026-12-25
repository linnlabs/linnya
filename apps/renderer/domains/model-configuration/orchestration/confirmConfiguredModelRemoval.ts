import { confirm } from '@shared/composables/confirmDialog';
import type { SettingsMessageResolver } from '@/domains/settings/public';
import { readModelRemovalScheduledTaskCount } from './readModelRemovalImpact';

/** 删除单个模型前的统一确认：列表、详情弹窗和“配置无效”共用，都先提醒指定了它的定时任务。 */
export async function confirmConfiguredModelRemoval(
  model: { readonly id: string; readonly displayName: string },
  settingsMessage: SettingsMessageResolver
): Promise<boolean> {
  const scheduledTaskCount = await readModelRemovalScheduledTaskCount(model.id);
  return confirm({
    title: settingsMessage('settings.modelDetails.delete'),
    message: settingsMessage('settings.modelDetails.confirmDelete', {
      modelName: model.displayName,
    }),
    confirmText: settingsMessage('settings.modelDetails.deleteConfirm'),
    ...(scheduledTaskCount > 0
      ? {
          riskMessage: settingsMessage('settings.modelDetails.scheduledTasksUseModel', {
            count: scheduledTaskCount,
          }),
        }
      : {}),
    isDangerousAction: true,
  });
}
