import { beforeAll, describe, expect, it } from 'vitest';
import { loadSearchPinyin, matchesSearchQuery } from '../src';

/**
 * 菜单里真实出现的条目（列类型、斜杠菜单、图表类型）和常见的多音字界面词，读音逐个手工标注。
 * 手标读音是这里的标准答案，不从拼音库取，这样拼音库把某个词读错时测试会失败。
 */
const LABELS: ReadonlyArray<readonly [text: string, reading: string]> = [
  ['文字', 'wen zi'], ['数字', 'shu zi'], ['日期', 'ri qi'], ['日期时间', 'ri qi shi jian'], ['复选框', 'fu xuan kuang'],
  ['单选', 'dan xuan'], ['多选', 'duo xuan'], ['网址', 'wang zhi'], ['状态', 'zhuang tai'], ['关联', 'guan lian'],
  ['图片', 'tu pian'], ['文件', 'wen jian'], ['负责人', 'fu ze ren'], ['周期', 'zhou qi'], ['货币', 'huo bi'],
  ['百分比', 'bai fen bi'], ['电话', 'dian hua'], ['邮箱', 'you xiang'], ['评分', 'ping fen'], ['自动编号', 'zi dong bian hao'],
  ['颜色', 'yan se'], ['一级标题', 'yi ji biao ti'], ['二级标题', 'er ji biao ti'], ['三级标题', 'san ji biao ti'],
  ['四级标题', 'si ji biao ti'], ['无序列表', 'wu xu lie biao'], ['有序列表', 'you xu lie biao'], ['引用块', 'yin yong kuai'],
  ['录音块', 'lu yin kuai'], ['代码块', 'dai ma kuai'], ['LaTeX 公式', 'gong shi'], ['水平分割线', 'shui ping fen ge xian'],
  ['表格块', 'biao ge kuai'], ['图片块', 'tu pian kuai'], ['AI 写作', 'xie zuo'], ['引用', 'yin yong'],
  ['柱状图', 'zhu zhuang tu'], ['折线图', 'zhe xian tu'], ['面积图', 'mian ji tu'], ['饼图', 'bing tu'], ['环形图', 'huan xing tu'],
  ['散点图', 'san dian tu'], ['雷达图', 'lei da tu'], ['组合图', 'zu he tu'],
  ['行高', 'hang gao'], ['重新生成', 'chong xin sheng cheng'], ['长文本', 'chang wen ben'], ['还原', 'huan yuan'],
  ['降序', 'jiang xu'], ['着色', 'zhuo se'], ['单元格', 'dan yuan ge'], ['背景色', 'bei jing se'], ['数据', 'shu ju'],
  ['银行', 'yin hang'], ['音乐', 'yin yue'], ['会计', 'kuai ji'], ['角色', 'jue se'], ['绿色', 'lv se'], ['差值', 'cha zhi'],
];

/**
 * 手算的期望：原文包含查询；或从某个字开头起，连续若干字，每个字打全拼或首字母、可以混打，最后一个字可只打开头。
 * 与 pinyin-pro match 默认的 precision=first、lastPrecision=start 一致，只是多音字只认词里的读音。
 */
function expectedHit(text: string, reading: string, query: string): boolean {
  if (text.toLowerCase().includes(query)) return true;
  const syllables = reading.split(' ');
  const from = (index: number, rest: string): boolean => {
    if (rest === '') return true;
    if (index >= syllables.length) return false;
    const syllable = syllables[index];
    return syllable.startsWith(rest)
      || (rest.startsWith(syllable) && from(index + 1, rest.slice(syllable.length)))
      || (rest[0] === syllable[0] && from(index + 1, rest.slice(1)));
  };
  return syllables.some((_, start) => from(start, query));
}

const LETTERS = [...'abcdefghijklmnopqrstuvwxyz'];
const TWO = LETTERS.flatMap(first => LETTERS.map(second => first + second));
const QUERIES = [...LETTERS, ...TWO, ...TWO.flatMap(pair => LETTERS.map(third => pair + third))];

describe('拼音搜索覆盖全部短输入', () => {
  beforeAll(() => loadSearchPinyin());

  it('一到三个字母的全部输入，在每个条目上的命中都与按常用读音手算的结果一致', () => {
    const mismatches: string[] = [];
    for (const query of QUERIES) {
      for (const [text, reading] of LABELS) {
        const actual = matchesSearchQuery([text], query);
        if (actual !== expectedHit(text, reading, query)) mismatches.push(`${query} ${actual ? '多命中' : '漏掉'} ${text}`);
      }
    }
    expect(mismatches).toEqual([]);
  });

  it('多词长查询逐词判断：每个词都按同一规则命中才算', () => {
    expect(matchesSearchQuery(['自动编号'], 'zdbianhao')).toBe(true);
    expect(matchesSearchQuery(['自动编号'], 'zidongbh')).toBe(true);
    expect(matchesSearchQuery(['水平分割线'], 'spfgx')).toBe(true);
    expect(matchesSearchQuery(['水平分割线'], 'fenge xian')).toBe(true);
    expect(matchesSearchQuery(['重新生成'], 'chongxin')).toBe(true);
    expect(matchesSearchQuery(['重新生成'], 'zhongxin')).toBe(false);
  });
});
