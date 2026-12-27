import { useLocalization } from '@app/localization';
import type { EditorLocalizationResult } from '../definitions/editorMessages';
import { createEditorMessageResolver } from '../functions/resolveEditorMessage';
import { ensureEditorLocalizationRegistered } from '../orchestration/ensureEditorLocalizationRegistered';

export function useEditorLocalization(): EditorLocalizationResult {
  ensureEditorLocalizationRegistered();
  const { currentLocale, message } = useLocalization();

  return {
    currentLocale,
    editorMessage: createEditorMessageResolver(message),
  };
}
