// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
  annotationAiShortcutLabel,
  annotationCreateShortcutLabel,
  isAnnotationAiShortcut,
} from './annotationShortcut';

function keyEvent(init: KeyboardEventInit): KeyboardEvent {
  return new KeyboardEvent('keydown', init);
}

describe('annotationShortcut', () => {
  it('formats distinct platform labels for create and AI actions', () => {
    expect(annotationCreateShortcutLabel(true)).toBe('⌘⌥A');
    expect(annotationCreateShortcutLabel(false)).toBe('Ctrl+Alt+M');
    expect(annotationAiShortcutLabel(true)).toBe('⌃⌥A');
    expect(annotationAiShortcutLabel(false)).toBe('Ctrl+Alt+A');
  });

  it('matches macOS Control+Option+A via physical KeyA even when event.key is å', () => {
    expect(isAnnotationAiShortcut(keyEvent({
      ctrlKey: true,
      altKey: true,
      code: 'KeyA',
      key: 'å',
    }))).toBe(true);
    expect(isAnnotationAiShortcut(keyEvent({
      ctrlKey: true,
      altKey: true,
      code: 'KeyA',
      key: 'a',
    }))).toBe(true);
    expect(isAnnotationAiShortcut(keyEvent({
      ctrlKey: true,
      altKey: true,
      key: 'A',
    }))).toBe(true);
  });

  it('does not conflict with create-annotation shortcuts or extra modifiers', () => {
    expect(isAnnotationAiShortcut(keyEvent({
      metaKey: true,
      altKey: true,
      code: 'KeyA',
      key: 'å',
    }))).toBe(false);
    expect(isAnnotationAiShortcut(keyEvent({
      ctrlKey: true,
      altKey: true,
      code: 'KeyM',
      key: 'µ',
    }))).toBe(false);
    expect(isAnnotationAiShortcut(keyEvent({
      ctrlKey: true,
      altKey: true,
      metaKey: true,
      code: 'KeyA',
      key: 'å',
    }))).toBe(false);
    expect(isAnnotationAiShortcut(keyEvent({
      ctrlKey: true,
      altKey: true,
      shiftKey: true,
      code: 'KeyA',
      key: 'Å',
    }))).toBe(false);
  });
});
