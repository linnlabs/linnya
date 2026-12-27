import {
  MARKDOWN_REVISION_SETTINGS_GET_CHANNEL,
  MARKDOWN_REVISION_SETTINGS_SET_CHANNEL,
  MarkdownRevisionSettingsSchema,
} from '@app/schemas';
import type { MarkdownRevisionSettingsPort } from '../../document-file-write/createMarkdownRevisionSettings';
import type { BackendRendererRequestRegistryPort } from '../definitions/backendRendererRequest';

export function registerMarkdownRevisionSettingsRequests(
  settings: MarkdownRevisionSettingsPort,
  registry: BackendRendererRequestRegistryPort,
): void {
  registry.handle(MARKDOWN_REVISION_SETTINGS_GET_CHANNEL, () => MarkdownRevisionSettingsSchema.parse(settings.read()));
  registry.handle(MARKDOWN_REVISION_SETTINGS_SET_CHANNEL, request =>
    MarkdownRevisionSettingsSchema.parse(settings.write(MarkdownRevisionSettingsSchema.parse(request))),
  );
}
