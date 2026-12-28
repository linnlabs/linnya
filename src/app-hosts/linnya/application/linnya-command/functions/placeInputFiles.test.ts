import { describe, expect, it } from 'vitest';
import { placeInputFiles } from './placeInputFiles';

const place = (argv: readonly string[], options: readonly string[], texts: Record<string, string>) => placeInputFiles(
  argv,
  argv.flatMap((token, index) => {
    const separate = options.find(option => argv[index - 1] === option);
    if (separate) return [{ option: separate, path: token }];
    const joined = options.find(option => token.startsWith(`${option}=`));
    return joined ? [{ option: joined, path: token.slice(joined.length + 1) }] : [];
  }),
  new Map(Object.entries(texts)),
);

describe('把终端送来的文件放进会话目录，并改写命令里的路径', () => {
  it('两种写法都改写成 inputs/ 里的位置，命令其余部分不动', () => {
    expect(place(
      ['base', 'write', 'rows', 'workspace:/选题.base', '--file', '/Users/me/选题 数据.json'], ['--file'], { '/Users/me/选题 数据.json': '[]' },
    )).toEqual({
      status: 'placed',
      argv: ['base', 'write', 'rows', 'workspace:/选题.base', '--file', 'inputs/选题_数据.json'],
      inputFiles: [{ name: '选题_数据.json', text: '[]' }],
    });
    expect(place(['canvas', 'apply', '--ops-file=../batch.json'], ['--ops-file'], { '../batch.json': '[1]' })).toEqual({
      status: 'placed', argv: ['canvas', 'apply', '--ops-file=inputs/batch.json'], inputFiles: [{ name: 'batch.json', text: '[1]' }],
    });
  });

  it('只换命令申报的那个位置：别处出现同样的文字时原样保留', () => {
    expect(place(['base', 'write', '--note', 'a.json', '--file', 'a.json'], ['--file'], { 'a.json': '{}' })).toMatchObject({
      argv: ['base', 'write', '--note', 'a.json', '--file', 'inputs/a.json'],
    });
  });

  it('不同目录的同名文件各有位置，只差大小写也算同名；同一份文件用两次只放一份', () => {
    expect(place(['x', '--a', 'one/data.csv', '--b', 'two/DATA.csv', '--c', 'one/data.csv'], ['--a', '--b', '--c'], {
      'one/data.csv': '1', 'two/DATA.csv': '2',
    })).toEqual({
      status: 'placed',
      argv: ['x', '--a', 'inputs/data.csv', '--b', 'inputs/DATA-2.csv', '--c', 'inputs/data.csv'],
      inputFiles: [{ name: 'data.csv', text: '1' }, { name: 'DATA-2.csv', text: '2' }],
    });
  });

  it('对话里已有的文件不用终端送；内容还没送来的列出来', () => {
    expect(place(['x', '--file', 'conversation:/inputs/a.json'], ['--file'], {})).toEqual({
      status: 'placed', argv: ['x', '--file', 'conversation:/inputs/a.json'], inputFiles: [],
    });
    expect(place(['x', '--a', 'here.json', '--b', 'missing.json'], ['--a', '--b'], { 'here.json': '1' }))
      .toEqual({ status: 'missing', paths: ['missing.json'] });
  });

  it('名称放不下或以点开头时换成普通文件名', () => {
    const placed = place(['x', '--a', `/tmp/${'长'.repeat(90)}.json`, '--b', '.env'], ['--a', '--b'], {
      [`/tmp/${'长'.repeat(90)}.json`]: '1', '.env': '2',
    });
    expect(placed).toMatchObject({ inputFiles: [{ name: `${'长'.repeat(60)}.json` }, { name: '_env' }] });
    // 名称中间有点时，点后面整段都算扩展名。
    expect(place(['x', '--a', `v1.${'x'.repeat(200)}`], ['--a'], { [`v1.${'x'.repeat(200)}`]: '1' }))
      .toMatchObject({ inputFiles: [{ name: `v1.${'x'.repeat(19)}` }] });
  });
});
