import { describe, expect, it } from 'vitest';
import { mergeAgentColorChanges } from '../functions/agentColors';

describe('mergeAgentColorChanges', () => {
  it('只改背景颜色时保留原图标颜色，原来跟随的继续跟随', () => {
    expect(mergeAgentColorChanges(
      { background: 'teal', tone: 'soft', glyph: null },
      { color: { background: 'rose', tone: 'solid' } },
    )).toEqual({ background: 'rose', tone: 'solid', glyph: null });

    expect(mergeAgentColorChanges(
      { background: 'teal', tone: 'soft', glyph: 'blue' },
      { color: { background: 'olive', tone: 'soft' } },
    )).toEqual({ background: 'olive', tone: 'soft', glyph: 'blue' });
  });

  it('只改图标颜色时保留原背景，follow 写回 null', () => {
    expect(mergeAgentColorChanges(
      { background: 'teal', tone: 'solid', glyph: null },
      { iconColor: 'amber' },
    )).toEqual({ background: 'teal', tone: 'solid', glyph: 'amber' });

    expect(mergeAgentColorChanges(
      { background: 'teal', tone: 'solid', glyph: 'amber' },
      { iconColor: null },
    )).toEqual({ background: 'teal', tone: 'solid', glyph: null });
  });

  it('两个参数都给时一起生效，都没给时保持原值', () => {
    const current = { background: 'teal', tone: 'soft', glyph: 'rose' } as const;
    expect(mergeAgentColorChanges(current, {
      color: { background: 'blue', tone: 'solid' },
      iconColor: 'gray',
    })).toEqual({ background: 'blue', tone: 'solid', glyph: 'gray' });
    expect(mergeAgentColorChanges(current, {})).toEqual(current);
  });
});
