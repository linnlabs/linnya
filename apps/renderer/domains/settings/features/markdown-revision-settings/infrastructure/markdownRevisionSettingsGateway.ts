import { MarkdownRevisionSettingsSchema } from '@app/schemas';
import type { MarkdownRevisionSettingsGateway } from '../definitions/markdownRevisionSettings';

export const markdownRevisionSettingsGateway: MarkdownRevisionSettingsGateway = {
  async read() {
    return MarkdownRevisionSettingsSchema.parse(await window.electronAPI.markdownRevisionSettings.getSettings());
  },
  async update(settings) {
    return MarkdownRevisionSettingsSchema.parse(await window.electronAPI.markdownRevisionSettings.setSettings(settings));
  },
};
