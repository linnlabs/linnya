import { describe, expect, it } from 'vitest';
import {
  IconLibraryItemSchema,
  IconLibraryMediaTypeSchema,
  IconLibraryNameSchema,
  type IconLibraryItem,
} from './icon-library';

function item(overrides: Partial<IconLibraryItem> = {}): IconLibraryItem {
  return {
    id: 'icon-1',
    name: 'Home',
    mediaType: 'image/svg+xml',
    tintable: true,
    createdAt: 1_000,
    removedAt: null,
    ...overrides,
  };
}

describe('icon library contract', () => {
  it('名称去首尾空白后 1–40 字且不含控制字符', () => {
    expect(IconLibraryNameSchema.parse('  Home  ')).toBe('Home');
    expect(IconLibraryNameSchema.safeParse('a').success).toBe(true);
    expect(IconLibraryNameSchema.safeParse('a'.repeat(40)).success).toBe(true);
    expect(IconLibraryNameSchema.safeParse('').success).toBe(false);
    expect(IconLibraryNameSchema.safeParse('   ').success).toBe(false);
    expect(IconLibraryNameSchema.safeParse('a'.repeat(41)).success).toBe(false);
    expect(IconLibraryNameSchema.safeParse('bad\nname').success).toBe(false);
    expect(IconLibraryNameSchema.safeParse('bad\tname').success).toBe(false);
  });

  it('媒体类型只接受 SVG 和 PNG，条目对象严格且移除时间可空', () => {
    expect(IconLibraryMediaTypeSchema.parse('image/svg+xml')).toBe('image/svg+xml');
    expect(IconLibraryMediaTypeSchema.parse('image/png')).toBe('image/png');
    expect(IconLibraryMediaTypeSchema.safeParse('image/jpeg').success).toBe(false);
    expect(IconLibraryMediaTypeSchema.safeParse('image/webp').success).toBe(false);

    expect(IconLibraryItemSchema.parse(item())).toEqual(item());
    expect(IconLibraryItemSchema.parse(item({ mediaType: 'image/png', tintable: false }))).toEqual(
      item({ mediaType: 'image/png', tintable: false }),
    );
    expect(IconLibraryItemSchema.parse(item({ removedAt: 2_000 })).removedAt).toBe(2_000);
    expect(IconLibraryItemSchema.safeParse({ ...item(), extra: true }).success).toBe(false);
    expect(IconLibraryItemSchema.safeParse({ ...item(), id: ' ' }).success).toBe(false);
    expect(IconLibraryItemSchema.safeParse({ ...item(), tintable: 'yes' }).success).toBe(false);
    expect(IconLibraryItemSchema.safeParse({ ...item(), createdAt: -1 }).success).toBe(false);
    expect(IconLibraryItemSchema.safeParse({ ...item(), createdAt: 1.5 }).success).toBe(false);
    expect(IconLibraryItemSchema.safeParse({ ...item(), removedAt: -1 }).success).toBe(false);
  });
});
