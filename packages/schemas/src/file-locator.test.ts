import { describe, expect, it } from 'vitest';

import {
  ConversationFileLocatorSchema,
  FileLocatorSchema,
  HostFileLocatorSchema,
  WorkspaceFileLocatorSchema,
  formatConversationFileLocator,
  formatHostFileLocator,
  formatWorkspaceFileLocator,
  normalizeMarkdownLogicalFileLocator,
  parseFileLocator,
} from './file-locator';

describe('file locator contract', () => {
  it('parses canonical Workspace and conversation locators without encoding Unicode or spaces', () => {
    expect(parseFileLocator('workspace:/项目资料/报告 final.md')).toEqual({
      kind: 'workspace',
      locator: 'workspace:/项目资料/报告 final.md',
      path: '/项目资料/报告 final.md',
    });
    expect(parseFileLocator('conversation:/slides-renders/第 1 页.png')).toEqual({
      kind: 'conversation',
      locator: 'conversation:/slides-renders/第 1 页.png',
      relativePath: 'slides-renders/第 1 页.png',
    });
    expect(formatWorkspaceFileLocator('/')).toBe('workspace:/');
    expect(formatConversationFileLocator('out/a.png')).toBe('conversation:/out/a.png');
  });

  it('把 #、?、% 当作名称里的普通字符，原样往返', () => {
    for (const path of ['/C# 笔记.md', '/Why?.md', '/50% 方案.md', '/A%20B.md']) {
      expect(formatWorkspaceFileLocator(path)).toBe(`workspace:${path}`);
      expect(parseFileLocator(`workspace:${path}`)).toMatchObject({ kind: 'workspace', path });
      expect(parseFileLocator(formatConversationFileLocator(path.slice(1))))
        .toMatchObject({ kind: 'conversation', relativePath: path.slice(1) });
    }
  });

  it('只解码一次 Markdown 链接目标里的 percent escape，并拒绝歧义路径段与非法编码', () => {
    expect(normalizeMarkdownLogicalFileLocator('conversation:/assets/my%20chart.png', 'conversation:'))
      .toBe('conversation:/assets/my chart.png');
    expect(normalizeMarkdownLogicalFileLocator('workspace:/literal%2520name.md', 'workspace:'))
      .toBe('workspace:/literal%20name.md');
    expect(normalizeMarkdownLogicalFileLocator('conversation:/C%23%20why%3F.png', 'conversation:'))
      .toBe('conversation:/C# why?.png');
    expect(() => normalizeMarkdownLogicalFileLocator('conversation:/..%2Foutside.png', 'conversation:'))
      .toThrow('歧义路径段');
    expect(() => normalizeMarkdownLogicalFileLocator('conversation:/a%zz.png', 'conversation:'))
      .toThrow(URIError);
  });

  it('rejects naked, ambiguous and non-canonical custom-scheme paths', () => {
    for (const value of [
      '/docs/a.md',
      'docs/a.md',
      'workspace:docs/a.md',
      'workspace:/docs//a.md',
      'workspace:/docs/./a.md',
      'workspace:/docs/../a.md',
      'conversation:/',
      ' conversation:/out/a.png',
    ]) {
      expect(FileLocatorSchema.safeParse(value).success, value).toBe(false);
    }
    expect(WorkspaceFileLocatorSchema.safeParse('conversation:/a.png').success).toBe(false);
    expect(ConversationFileLocatorSchema.safeParse('workspace:/a.png').success).toBe(false);
  });

  it('formats POSIX, Windows drive and UNC host paths as canonical file URLs', () => {
    expect(formatHostFileLocator('/Users/name/项目 report.md'))
      .toBe('file:///Users/name/%E9%A1%B9%E7%9B%AE%20report.md');
    expect(formatHostFileLocator('C:\\Users\\name\\项目 report.md'))
      .toBe('file:///C:/Users/name/%E9%A1%B9%E7%9B%AE%20report.md');
    expect(formatHostFileLocator('C:\\')).toBe('file:///C:/');
    expect(formatHostFileLocator('\\\\Server\\Share\\项目 report.md'))
      .toBe('file://server/Share/%E9%A1%B9%E7%9B%AE%20report.md');
  });

  it('parses host file locators without pretending URL pathname is an OS path', () => {
    const locator = 'file:///Users/name/%E9%A1%B9%E7%9B%AE%20report.md';
    expect(parseFileLocator(locator)).toEqual({ kind: 'file', locator, url: locator });
    expect(HostFileLocatorSchema.safeParse('file:///Users/name/report.md?raw=1').success).toBe(false);
    expect(HostFileLocatorSchema.safeParse('file:///Users/name/../report.md').success).toBe(false);
    expect(HostFileLocatorSchema.safeParse('file:///Users/name/%2e%2e/report.md').success).toBe(false);
    expect(HostFileLocatorSchema.safeParse('file://LOCALHOST/Users/name/report.md').success).toBe(false);
  });
});
