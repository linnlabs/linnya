// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { annotationCreateShortcutLabel } from './annotationShortcut';

describe('annotationShortcut', () => {
  it('formats platform labels for the annotation create shortcut', () => {
    expect(annotationCreateShortcutLabel(true)).toBe('⌘⌥A');
    expect(annotationCreateShortcutLabel(false)).toBe('Ctrl+Alt+M');
  });
});
