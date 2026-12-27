import {
  DEFAULT_MARKDOWN_REVISION_MODE,
  MarkdownRevisionSettingsSchema,
  type MarkdownRevisionSettings,
} from '@app/schemas';
import { createProfileSettingsFile } from '../profile-settings/createProfileSettingsFile';

export interface MarkdownRevisionSettingsPort {
  read(): MarkdownRevisionSettings;
  write(request: MarkdownRevisionSettings): MarkdownRevisionSettings;
}

export function createMarkdownRevisionSettings(file: string): MarkdownRevisionSettingsPort {
  return createProfileSettingsFile({
    file,
    schema: MarkdownRevisionSettingsSchema,
    defaults: { mode: DEFAULT_MARKDOWN_REVISION_MODE },
  });
}
