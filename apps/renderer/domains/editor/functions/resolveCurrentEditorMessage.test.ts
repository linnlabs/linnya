import { createPinia, setActivePinia } from 'pinia';
import { afterAll, beforeEach, expect, it } from 'vitest';
import { unregisterMessageCatalogOwner, useLocalizationStore } from '@app/localization';
import { EDITOR_MESSAGE_CATALOG } from '../definitions/editorMessageCatalog';
import { resolveCurrentEditorMessage } from './resolveCurrentEditorMessage';

beforeEach(() => {
  setActivePinia(createPinia());
  useLocalizationStore().setCurrentLocale('en-US');
});

afterAll(() => unregisterMessageCatalogOwner(EDITOR_MESSAGE_CATALOG.owner));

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
