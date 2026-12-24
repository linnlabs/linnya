import { describe, expect, it } from 'vitest';

import {
  ConversationFileLocatorSchema,
  FileLocatorSchema,
  HostFileLocatorSchema,
  WorkspaceFileLocatorSchema,
  formatConversationFileLocator,
  formatHostFileLocator,
  formatWorkspaceFileLocator,
  hostFileLocatorPath,
  normalizeHostFileLocatorInput,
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

  it('照文件名原样写的电脑文件地址补成规范写法，指向同一个文件', () => {
    for (const path of [
      '/Users/me/合同 [2026]/云服务 续签#2.txt',
      '/Users/me/报价 100%.txt',
      '/Users/me/报价 50% 折扣 100%.txt',
      '/Users/me/为什么?.pdf',
      '/Volumes/example/照片/a+b & c.png',
    ]) {
      expect(normalizeHostFileLocatorInput(`file://${path}`)).toBe(formatHostFileLocator(path));
    }
    // 只转义了一部分、用了小写十六进制的，也认得出是同一个文件；规范的原样返回。
    const canonical = formatHostFileLocator('/Users/me/合同/报价 单.pdf');
    for (const value of ['file:///Users/me/合同/报价%20单.pdf', canonical.toLowerCase().replace('/users', '/Users'), canonical]) {
      expect(normalizeHostFileLocatorInput(value)).toBe(canonical);
    }
    // 空格已经转义、名称里又有百分号。
    expect(normalizeHostFileLocatorInput('file:///Users/me/报价%2050% 折扣.txt'))
      .toBe(formatHostFileLocator('/Users/me/报价 50% 折扣.txt'));
    expect(hostFileLocatorPath(HostFileLocatorSchema.parse(normalizeHostFileLocatorInput('file:///C:/资料/报价 单.txt'))))
      .toBe('C:\\资料\\报价 单.txt');
  });

  it('补转义不放宽路径本身的规则', () => {
    for (const value of [
      'file:///Users/me/合同/../密钥.txt',
      'file:///Users/me/合同/%2e%2e/密钥.txt',
      'file:///Users/me//合同.txt',
      'file:///Users/me/合同%2F密钥.txt',
      'file://localhost/Users/me/合同.txt',
      '/Users/me/合同.txt',
      'file:///Users/me/合同.txt\n',
    ]) {
      expect(FileLocatorSchema.safeParse(normalizeHostFileLocatorInput(value)).success, value).toBe(false);
    }
    // workspace: 与 conversation: 是逻辑路径，名称里的字符本来就原样写。
    expect(normalizeHostFileLocatorInput('workspace:/50% 方案.md')).toBe('workspace:/50% 方案.md');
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
