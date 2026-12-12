import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { registerMessageCatalogs, unregisterMessageCatalogOwner, useLocalizationStore } from '@app/localization';
import { EDITOR_MESSAGE_CATALOG } from '../definitions/editorMessageCatalog';
import { resolveCurrentEditorMessage } from './resolveCurrentEditorMessage';

beforeEach(() => {
  setActivePinia(createPinia());
  registerMessageCatalogs(EDITOR_MESSAGE_CATALOG);
  useLocalizationStore().setCurrentLocale('en-US');
});

afterEach(() => unregisterMessageCatalogOwner(EDITOR_MESSAGE_CATALOG.owner));

it.each([
  'editor.menu.imageDialog.title',
  'editor.menu.imageDialog.filterName',
  'editor.slash.imageDialog.title',
  'editor.slash.imageDialog.filterName',
] as const)('%s resolves to English in the image picker', key => {
  const message = resolveCurrentEditorMessage(key);
  expect(message).toMatch(/[A-Za-z]/u);
  expect(message).not.toMatch(/\p{Script=Han}/u);
});
