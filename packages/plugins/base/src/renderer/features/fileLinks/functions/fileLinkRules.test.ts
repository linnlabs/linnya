import { formatHostFileLocator, type HostFileLocator, type LocalFileStatus } from '@app/schemas';
import { describe, expect, it } from 'vitest';
import { fileCellEditorRegistration } from '../../grid';
import { defaultFileLinkTranslate } from '../definitions/fileLinkMessages';
import { menuForFileLink, orderForCell, presentFileLink, summarizeHidden } from './fileLinkPresentation';
import { applyRepair, inferRelocation, planRepair } from './fileLinkRepair';
import { createFileLinkText } from './fileLinkText';

/**
 * 文件列的业务规则：Host 回来的状态怎么说给用户、格子里露哪个文件、整批修复换哪些、粘贴文字收不收。
 * 不碰界面外观，只看用户会读到的字和会被写进表里的值。
 */

const mac = createFileLinkText(defaultFileLinkTranslate, 'mac');
const windows = createFileLinkText(defaultFileLinkTranslate, 'windows');
const loc = (path: string): HostFileLocator => formatHostFileLocator(path);
const ready = (openMode: Extract<LocalFileStatus, { state: 'ready' }>['openMode'] = { state: 'direct' }): LocalFileStatus => ({
  state: 'ready',
  kind: 'file',
  modifiedAtMs: Date.UTC(2026, 10, 3),
  sizeBytes: 2048,
  openMode,
});

describe('文件状态说给用户', () => {
  it('Host 说只能在访达中显示的类型，事先在格子上标出来，点名字不直接打开；Windows 上叫文件资源管理器', () => {
    const script = loc('/Users/me/发布脚本.command');
    const status = ready({ state: 'reveal_only', reason: 'executable' });
    const onMac = presentFileLink(script, status, mac, 'mac');
    expect(onMac.caption).toBe('只在访达中显示');
    expect(onMac.opensOnClick).toBe(false);
    expect(menuForFileLink(onMac, mac, { writable: true })[0]).toMatchObject({ action: 'open', disabledReason: expect.stringContaining('访达') });

    const onWindows = presentFileLink(loc('C:\\Users\\me\\setup.exe'), status, windows, 'windows');
    expect(onWindows.caption).toBe('只在文件资源管理器中显示');
  });

  it('导入、换电脑或 Agent 写进来的路径显示“等你确认”，菜单第一项是确认', () => {
    const item = presentFileLink(loc('/Users/me/合同/报价单.pdf'), { state: 'unreachable', reason: 'needs_authorization' }, mac, 'mac');
    expect(item.caption).toBe('等你确认');
    expect(item.tone).toBe('pending');
    expect(menuForFileLink(item, mac, { writable: true })[0]).toMatchObject({ action: 'confirm' });
  });

  it('文件不在了写“链接已失效”，可以重新选择；只读的地方菜单里没有改动项', () => {
    const item = presentFileLink(loc('/Users/me/旧合同.pdf'), { state: 'missing' }, mac, 'mac');
    expect(item.caption).toBe('链接已失效');
    const writable = menuForFileLink(item, mac, { writable: true }).flatMap(entry => (entry.separator ? [] : [entry.action]));
    expect(writable).toEqual(['copyPath', 'repick', 'remove']);
    const readonly = menuForFileLink(item, mac, { writable: false }).flatMap(entry => (entry.separator ? ['|'] : [entry.action]));
    expect(readonly).toEqual(['copyPath']);
  });

  it('格子里把最需要处理的文件放在外面，只改露出哪个，不改存储顺序；其余收成 +N 并在提示里说明状态', () => {
    const fine = presentFileLink(loc('/Users/me/a.pdf'), ready(), mac, 'mac');
    const pending = presentFileLink(loc('/Users/me/b.pdf'), { state: 'unreachable', reason: 'needs_authorization' }, mac, 'mac');
    const gone = presentFileLink(loc('/Users/me/c.pdf'), { state: 'missing' }, mac, 'mac');
    const stored = [fine, pending, gone];
    const ordered = orderForCell(stored);
    expect(ordered.map(item => item.name)).toEqual(['c.pdf', 'b.pdf', 'a.pdf']);
    expect(stored.map(item => item.name)).toEqual(['a.pdf', 'b.pdf', 'c.pdf']);
    expect(summarizeHidden(ordered)).toEqual({ count: 2, tooltip: 'b.pdf（等你确认）；a.pdf' });
  });
});

describe('整批修复', () => {
  const cell = (rowId: string, ...paths: string[]) => ({ rowId, version: 1, locators: paths.map(loc) });

  it('按重新选好的文件推出“哪个文件夹搬到了哪里”，文件名不同或位置太浅就不推', () => {
    const relocation = inferRelocation(loc('/Users/me/项目/合同/北辰.pdf'), loc('/Volumes/example/项目/合同/北辰.pdf'));
    expect(relocation).toEqual({ fromPrefix: loc('/Users/me'), toPrefix: loc('/Volumes/example') });
    expect(inferRelocation(loc('/Users/me/项目/合同/北辰.pdf'), loc('/Volumes/example/项目/合同/北辰-终版.pdf'))).toBeNull();
    // 有一边是磁盘根目录时不推：换整个根的范围太大，会把不相干的文件一起换掉。
    expect(inferRelocation(loc('/项目/北辰.pdf'), loc('/北辰.pdf'))).toBeNull();
  });

  it('只换在原文件夹里的链接；新位置上查到的换，查不到的保持原路径并列出来', () => {
    const relocation = inferRelocation(loc('/Users/me/项目/合同/北辰.pdf'), loc('/Volumes/example/项目/合同/北辰.pdf'));
    expect(relocation).not.toBeNull();
    if (!relocation) return;
    const plan = planRepair(
      [
        cell('r2', '/Users/me/项目/合同/华东.pdf', '/Users/you/无关.pdf'),
        cell('r3', '/Users/me/项目/合同/西南.pdf'),
        cell('r4', '/Users/you/无关2.pdf'),
      ],
      relocation
    );
    expect(plan?.linkCount).toBe(2);
    expect(plan?.cells.map(c => c.rowId)).toEqual(['r2', 'r3']);
    if (!plan) return;
    const result = applyRepair(plan, new Set([loc('/Volumes/example/项目/合同/华东.pdf')]));
    expect(result.writes).toEqual([
      {
        rowId: 'r2',
        version: 1,
        before: [loc('/Users/me/项目/合同/华东.pdf'), loc('/Users/you/无关.pdf')],
        after: [loc('/Volumes/example/项目/合同/华东.pdf'), loc('/Users/you/无关.pdf')],
        replaced: 1,
      },
    ]);
    expect(result.notFound).toEqual(['/Users/me/项目/合同/西南.pdf']);
  });
});

describe('粘贴文字进文件格', () => {
  const parse = (text: string) => fileCellEditorRegistration.parsePaste?.(text, { translate: defaultFileLinkTranslate });

  it('收绝对路径（一行一个、访达带引号、file: 地址、Windows 盘符），存成文件链接', () => {
    expect(parse('"/Users/me/合同/报价单.pdf"\nfile:///Volumes/example/%E7%B4%A0%E6%9D%90\nC:\\Users\\me\\a.docx')).toEqual({
      ok: true,
      value: {
        kind: 'files',
        locators: [loc('/Users/me/合同/报价单.pdf'), loc('/Volumes/example/素材'), loc('C:\\Users\\me\\a.docx')],
      },
    });
    expect(parse('')).toEqual({ ok: true, value: null });
  });

  it('相对路径和 ~ 开头的路径整格拒收，说清楚要从访达拖或复制', () => {
    const relative = parse('合同/报价单.pdf');
    expect(relative).toMatchObject({ ok: false, message: expect.stringContaining('“合同/报价单.pdf”不是完整路径') });
    const home = parse('/Users/me/a.pdf\n~/Desktop/b.pdf');
    expect(home).toMatchObject({ ok: false, message: expect.stringContaining('以 ~ 开头') });
  });

  it('复制出去是一行一个完整路径，粘回来得到同样的值', () => {
    const value = { kind: 'files', locators: [loc('/Users/me/a b.pdf'), loc('/Volumes/example/c')] };
    const text = fileCellEditorRegistration.toDraft(value);
    expect(text).toBe('/Users/me/a b.pdf\n/Volumes/example/c');
    expect(parse(text)).toEqual({ ok: true, value });
  });
});
