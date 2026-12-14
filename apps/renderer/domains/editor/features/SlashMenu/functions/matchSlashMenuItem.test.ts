// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from 'vitest';
import { loadSearchPinyin } from '@linnya/renderer-ui';
import { EDITOR_MESSAGE_FALLBACKS } from '../../../definitions/editorMessageCatalog';
import { createSlashMenuItems } from '../definitions/slashMenuItems';
import { matchSlashMenuItem } from './matchSlashMenuItem';

describe('matchSlashMenuItem', () => {
  beforeAll(() => loadSearchPinyin());

  const sampleItems = [
    { id: 'heading1', title: '一级标题', shortcut: '#', aliases: ['一级标题', 'h1'] },
    { id: 'heading3', title: '三级标题', shortcut: '###', aliases: ['三级标题', 'h3'] },
    { id: 'codeBlock', title: '代码块', shortcut: '```', aliases: ['代码块', 'code'] },
    { id: 'tableBlock', title: '表格块', aliases: ['表格块', 'table'] },
    { id: 'latexBlock', title: 'LaTeX 公式', shortcut: '$$', aliases: ['LaTeX 公式', 'latex'] },
    { id: 'horizontalRule', title: '水平分割线', shortcut: '---', aliases: ['水平分割线', 'divider', 'hr'] },
  ];

  it('空查询返回全部候选项', () => {
    expect(sampleItems.filter((item) => matchSlashMenuItem(item, ''))).toHaveLength(sampleItems.length);
  });

  it('从正式条目的中文名和同义词推导拼音，同时支持英文缩写和图表分组', () => {
    const { items } = createSlashMenuItems(key => EDITOR_MESSAGE_FALLBACKS[key]);
    const ids = (query: string) => items.filter(item => matchSlashMenuItem(item, query)).map(item => item.id);
    expect(ids('yjbt')).toEqual(['heading1']);
    expect(ids('ol')).toContain('orderedList');
    expect(ids('xiezhu')).toContain('aiWriting');
    expect(ids('shuipingxian')).toContain('horizontalRule');
    expect(ids('wenxian')).toContain('citation');
    const charts = items.filter(item => item.id.startsWith('chart-'));
    for (const query of ['tb', 'tubiao']) {
      expect(ids(query)).toEqual(expect.arrayContaining(charts.map(item => item.id)));
    }
  });

  it('支持拼音首字母匹配（dm/bt/bg/gs/fgx）与 Markdown 符号匹配', () => {
    expect(sampleItems.filter((item) => matchSlashMenuItem(item, 'dm')).map((i) => i.id)).toContain('codeBlock');
    expect(sampleItems.filter((item) => matchSlashMenuItem(item, 'bt')).map((i) => i.id)).toEqual(['heading1', 'heading3']);
    expect(sampleItems.filter((item) => matchSlashMenuItem(item, 'h3')).map((i) => i.id)).toEqual(['heading3']);
    expect(sampleItems.filter((item) => matchSlashMenuItem(item, 'bg')).map((i) => i.id)).toContain('tableBlock');
    expect(sampleItems.filter((item) => matchSlashMenuItem(item, 'gs')).map((i) => i.id)).toContain('latexBlock');
    expect(sampleItems.filter((item) => matchSlashMenuItem(item, 'fgx')).map((i) => i.id)).toContain('horizontalRule');
    expect(sampleItems.filter((item) => matchSlashMenuItem(item, '###')).map((i) => i.id)).toEqual(['heading3']);
  });

  it('支持英文别名与子序列模糊检索（tbl -> tableBlock, cblk -> codeBlock）', () => {
    expect(sampleItems.filter((item) => matchSlashMenuItem(item, 'tbl')).map((i) => i.id)).toContain('tableBlock');
    expect(sampleItems.filter((item) => matchSlashMenuItem(item, 'cblk')).map((i) => i.id)).toContain('codeBlock');
  });
});
