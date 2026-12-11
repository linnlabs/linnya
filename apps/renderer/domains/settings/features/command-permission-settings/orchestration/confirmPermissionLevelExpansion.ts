import { confirm } from '@shared/composables/confirmDialog';
import type { SettingsMessageResolver } from '../../../definitions/settingsMessages';
import { standardPermissionLimitsWriteLocations } from '../functions/standardPermissionWriteBoundary';

export function confirmPermissionLevelExpansion(
  settingsMessage: SettingsMessageResolver,
  level: 'standard' | 'full_access',
  /**
   * 对话里沿用设置页的内容，只把标题换成对这个对话说的。
   * 定时任务另在风险提示后追加一段警告（空一行接上）。
   */
  options: { readonly title?: string; readonly riskAppendix?: string } = {},
): Promise<boolean> {
  const prefix = level === 'standard'
    ? 'settings.commandPermission.confirmExpansion.standard'
    : 'settings.commandPermission.confirmExpansion.fullAccess';
  const limitsWriteLocations = standardPermissionLimitsWriteLocations(navigator.userAgent);

  return confirm({
    title: options.title ?? settingsMessage(`${prefix}.title`),
    message: level === 'standard' && !limitsWriteLocations
      ? settingsMessage('settings.commandPermission.confirmExpansion.standard.messageWithoutWriteBoundary')
      : settingsMessage(`${prefix}.message`),
    sections: level === 'standard'
      ? [
        {
          title: settingsMessage('settings.commandPermission.confirmExpansion.standard.files.title'),
          items: [
            settingsMessage(limitsWriteLocations
              ? 'settings.commandPermission.confirmExpansion.standard.files.scope'
              : 'settings.commandPermission.confirmExpansion.standard.files.scopeWithoutWriteBoundary'),
            settingsMessage('settings.commandPermission.confirmExpansion.standard.files.riskyOperations'),
          ],
        },
        {
          title: settingsMessage('settings.commandPermission.confirmExpansion.standard.commands.title'),
          items: [
            settingsMessage('settings.commandPermission.confirmExpansion.standard.commands.run'),
            settingsMessage('settings.commandPermission.confirmExpansion.standard.commands.network'),
          ],
        },
      ]
      : [
        {
          title: settingsMessage('settings.commandPermission.confirmExpansion.fullAccess.files.title'),
          items: [
            settingsMessage('settings.commandPermission.confirmExpansion.fullAccess.files.operations'),
          ],
        },
        {
          title: settingsMessage('settings.commandPermission.confirmExpansion.fullAccess.commands.title'),
          items: [
            settingsMessage('settings.commandPermission.confirmExpansion.fullAccess.commands.run'),
            settingsMessage('settings.commandPermission.confirmExpansion.fullAccess.commands.network'),
          ],
        },
      ],
    riskMessage: options.riskAppendix
      ? `${settingsMessage(`${prefix}.risk`)}\n\n${options.riskAppendix}`
      : settingsMessage(`${prefix}.risk`),
    confirmText: settingsMessage('settings.commandPermission.confirmExpansion.confirm'),
    cancelText: settingsMessage('settings.commandPermission.confirmExpansion.cancel'),
    isDangerousAction: true,
    width: '520px',
  });
}
