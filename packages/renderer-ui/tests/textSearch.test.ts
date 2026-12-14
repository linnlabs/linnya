import { beforeAll, describe, expect, it } from 'vitest';
import { loadSearchPinyin, matchesSearchQuery, matchSearchText } from '../src';

describe('搜索相关度与原文高亮', () => {
  beforeAll(() => loadSearchPinyin());

  it('同一查询按完全相同、开头、包含、拼音、子序列排序', () => {
    const results = ['邮箱', 'yx', 'y-x', 'myYX', 'YX 地址'].map(text => ({
      text,
      score: matchSearchText(text, 'yx', { subsequence: true })?.score,
    }));
    expect(results.sort((a, b) => (b.score ?? 0) - (a.score ?? 0))).toEqual([
      { text: 'yx', score: 5 },
      { text: 'YX 地址', score: 4 },
      { text: 'myYX', score: 3 },
      { text: '邮箱', score: 2 },
      { text: 'y-x', score: 1 },
    ]);
  });

  it('全角字母、标点和空格与半角互通，高亮仍可从原文直接截取', () => {
    const text = '📮Ｅｍａｉｌ！　地址';
    const result = matchSearchText(text, '地址　email!');
    expect(result?.ranges.map(({ start, end }) => text.slice(start, end))).toEqual(['Ｅｍａｉｌ！', '地址']);
    expect(matchesSearchQuery(['Email'], 'ｅｍａｉｌ')).toBe(true);
    expect(matchSearchText('①', '1')).toBeNull();
  });

  it('全拼、首字母和两者混打定位同一段汉字，多音字只认词里的读音', () => {
    for (const query of ['youxiang', 'YX', 'ｙｏｕｘ', 'youx', 'yxiang']) {
      expect(matchSearchText('收件邮箱地址', query)?.ranges).toEqual([{ start: 2, end: 4 }]);
    }
    expect(matchSearchText('行高', 'hang')?.ranges).toEqual([{ start: 0, end: 1 }]);
    expect(matchSearchText('行高', 'xing')).toBeNull();
    // “期”另有 jī 的读音，但“日期”里读 qī
    for (const query of ['j', 'ji', 'rj']) expect(matchesSearchQuery(['日期'], query)).toBe(false);
    for (const query of ['rq', 'riqi', 'rqi', 'riq']) expect(matchesSearchQuery(['日期'], query)).toBe(true);
    expect(matchesSearchQuery(['绿色'], 'lvse')).toBe(true);
  });

  it('拼音从某个汉字开头起算，不从英文单词中间起步跨进汉字', () => {
    expect(matchesSearchQuery(['AI 写作'], 'xz')).toBe(true);
    expect(matchesSearchQuery(['AI 写作'], 'ix')).toBe(false);
    expect(matchesSearchQuery(['LaTeX 公式'], 'xg')).toBe(false);
    expect(matchesSearchQuery(['文件'], 'jian')).toBe(true);
  });

  it('前文含大小写展开、组合重音和韩文时，拼音与文字命中都指向原文', () => {
    const text = 'İ e\u0301 한글 邮箱 Email';
    const result = matchSearchText(text, 'email yx');
    expect(result?.ranges.map(({ start, end }) => text.slice(start, end))).toEqual(['邮箱', 'Email']);
  });

  it('乱序多词缺一不可，按最弱命中计分并合并重叠区间', () => {
    expect(matchSearchText('邮箱', 'xiang  邮')).toEqual({ score: 2, ranges: [{ start: 0, end: 2 }] });
    expect(matchSearchText('邮箱 地址', '地址 邮箱 yx 邮')?.ranges).toEqual([
      { start: 0, end: 2 }, { start: 3, end: 5 },
    ]);
    expect(matchSearchText('邮箱', '邮 电话')).toBeNull();
    expect(matchesSearchQuery(['邮箱', 'Work Email'], 'work　yx')).toBe(true);
    expect(matchesSearchQuery(['邮箱', 'Work Email'], 'yx personal')).toBe(false);
    expect(matchesSearchQuery([], '　 ')).toBe(true);
    expect(matchSearchText('邮箱', '　 ')).toBeNull();
  });

  it('仅显式开启时按原文跳字，英文普通查询不会误命中，也不对拼音跳字', () => {
    // 拼音库会跨过原文空格；纯英文或没有拉丁字母的查询应遵守原文连续匹配。
    expect(matchesSearchQuery(['E mail'], 'email')).toBe(false);
    expect(matchesSearchQuery(['邮 箱'], '邮箱')).toBe(false);
    expect(matchesSearchQuery(['codeBlock'], 'cblk')).toBe(false);
    expect(matchSearchText('codeBlock', 'cblk')).toBeNull();
    expect(matchSearchText('codeBlock', 'cblk', { subsequence: true })?.ranges).toEqual([
      { start: 0, end: 1 }, { start: 4, end: 6 }, { start: 8, end: 9 },
    ]);
    expect(matchesSearchQuery(['邮件箱'], 'yx', { subsequence: true })).toBe(false);
  });

  it('看不见的别名只按词首、至少两个字符命中，汉字查询照常', () => {
    const number = { aliases: ['Number', 'number'] };
    const checkbox = { aliases: ['Checkbox', 'checkbox'] };
    expect(matchesSearchQuery(['数字'], 'b', number)).toBe(false);
    expect(matchesSearchQuery(['复选框'], 'b', checkbox)).toBe(false);
    expect(matchesSearchQuery(['数字'], 'n', number)).toBe(false);
    expect(matchesSearchQuery(['数字'], 'nu', number)).toBe(true);
    expect(matchesSearchQuery(['复选框'], 'box', checkbox)).toBe(false);
    expect(matchesSearchQuery(['复选框'], 'check', checkbox)).toBe(true);
    // 看得见的文字仍按包含和拼音命中
    expect(matchesSearchQuery(['货币'], 'b', { aliases: ['Currency'] })).toBe(true);
    // 分隔符、小写转大写和连续汉字的第一个字都算词首
    expect(matchesSearchQuery(['多选'], 'select', { aliases: ['multi_select'] })).toBe(true);
    expect(matchesSearchQuery(['代码块'], 'block', { aliases: ['codeBlock'] })).toBe(true);
    expect(matchesSearchQuery(['代码块'], 'lock', { aliases: ['codeBlock'] })).toBe(false);
    expect(matchesSearchQuery(['Formula'], 'gongshi', { aliases: ['LaTeX 公式'] })).toBe(true);
    expect(matchesSearchQuery(['Formula'], 'shi', { aliases: ['LaTeX 公式'] })).toBe(false);
    expect(matchesSearchQuery(['Citation'], '文献', { aliases: ['参考文献'] })).toBe(true);
    // 跳字也要从词首起步
    expect(matchesSearchQuery(['代码块'], 'cblk', { subsequence: true, aliases: ['codeBlock'] })).toBe(true);
    expect(matchesSearchQuery(['代码块'], 'ock', { subsequence: true, aliases: ['codeBlock'] })).toBe(false);
  });
});
