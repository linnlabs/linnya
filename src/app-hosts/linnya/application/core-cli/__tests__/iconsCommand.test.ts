import Database from 'better-sqlite3';
import { access, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BackendPluginCliResult } from '@linnya/plugin-host-contract/backend';
import { createNodePhysicalFileReader } from '../../../adapters/file-read';
import { createVisionForegroundMask } from '../../../adapters/foreground-mask';
import { getCustomAgentsSchemaProviders } from 'src/domains/custom-agents';
import { getIconLibrarySchemaProviders } from 'src/domains/icon-library';
import { formatIconFailure } from '../functions/formatIcons';
import { createUserCustomizations } from '../../user-customizations';
import { createCoreCli } from '../orchestration/createCoreCli';

const roots: string[] = [];
let db: Database.Database;
let cli: ReturnType<typeof createCoreCli>;

const activity = {
  runs: { readCandidates: async () => { throw new Error('unused'); } },
  approvals: { readControlPending: () => { throw new Error('unused'); } },
};

function createSchema(database: Database.Database): void {
  database.exec('CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL)');
  for (const provider of [...getCustomAgentsSchemaProviders(), ...getIconLibrarySchemaProviders()]) {
    for (const statement of provider.getSchema()) database.exec(statement);
  }
}

beforeEach(() => {
  db = new Database(':memory:');
  createSchema(db);
  const customizations = createUserCustomizations(db, {
    publishCustomAgentsChanged() {},
    publishIconLibraryChanged() {},
  });
  cli = createCoreCli(db, 4000, createNodePhysicalFileReader(), createVisionForegroundMask(), activity, undefined, undefined, () => customizations);
});

afterEach(async () => {
  vi.restoreAllMocks();
  db.close();
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

async function workDirectory(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'linnya-icons-cli-'));
  roots.push(root);
  return root;
}

async function run(root: string, argv: readonly string[]): Promise<BackendPluginCliResult & { access?: unknown }> {
  const preparation = cli.prepare({ argv: ['icons', ...argv], invocationId: 'test', conversationRoot: root });
  if (preparation.status === 'completed') return preparation.result;
  const result = await preparation.plan.execute({ hostContext: null, signal: new AbortController().signal });
  return { ...result, access: preparation.plan.access };
}

const svg = (color: string) => (
  `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><rect width="24" height="24" fill="${color}"/></svg>`
);

describe('linnya icons', () => {
  it('存一个单色 SVG 和一张 PNG，按最新在前列出；--json 输出条目数组', async () => {
    const root = await workDirectory();
    let now = 1_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now++);
    await mkdir(path.join(root, 'icons'));
    await writeFile(path.join(root, 'icons', 'logo.svg'), svg('#111111'));
    const png = await sharp({ create: { width: 24, height: 24, channels: 4, background: '#ff0000' } }).png().toBuffer();
    await writeFile(path.join(root, 'icons', 'photo.png'), png);

    const empty = await run(root, ['list']);
    expect(empty).toMatchObject({ exitCode: 0, stdout: '还没有图标。\n', stderr: '' });
    expect(await run(root, ['list', '--json'])).toMatchObject({ exitCode: 0, stdout: '[]\n', stderr: '' });

    const addedSvg = await run(root, ['add', 'icons/logo.svg']);
    expect(addedSvg).toMatchObject({ exitCode: 0, stderr: '', access: expect.objectContaining({
      internalDataAccess: 'write', conversationFiles: 'read',
    }) });
    const svgLine = addedSvg.stdout.match(/^(\S+) logo 单色\n$/u);
    expect(svgLine).not.toBeNull();
    const svgId = svgLine?.[1];

    const addedPng = await run(root, ['add', 'conversation:/icons/photo.png']);
    expect(addedPng).toMatchObject({ exitCode: 0, stderr: '' });
    const pngLine = addedPng.stdout.match(/^(\S+) photo 原色\n$/u);
    expect(pngLine).not.toBeNull();
    const pngId = pngLine?.[1];

    const listed = await run(root, ['list']);
    expect(listed).toMatchObject({
      exitCode: 0,
      stdout: `${pngId} photo 原色\n${svgId} logo 单色\n`,
      stderr: '',
      access: expect.objectContaining({ internalDataAccess: 'required', conversationFiles: 'none' }),
    });

    const json = await run(root, ['list', '--json']);
    expect(json.exitCode).toBe(0);
    const items = JSON.parse(json.stdout) as { id: string; name: string; mediaType: string; tintable: boolean }[];
    expect(items.map(item => [item.id, item.name, item.mediaType, item.tintable])).toEqual([
      [pngId, 'photo', 'image/png', false],
      [svgId, 'logo', 'image/svg+xml', true],
    ]);
    expect(items[0]).toMatchObject({ createdAt: expect.any(Number), removedAt: null });
  });

  it('默认名取自文件名（去扩展名），超长截断；同名文件不报错，同样内容返回已有条目', async () => {
    const root = await workDirectory();
    await mkdir(path.join(root, '一'));
    await mkdir(path.join(root, '二'));
    await writeFile(path.join(root, '一', 'icon.svg'), svg('#111111'));
    await writeFile(path.join(root, '二', 'icon.svg'), svg('#222222'));

    const first = await run(root, ['add', '一/icon.svg']);
    const second = await run(root, ['add', '二/icon.svg']);
    expect(first.exitCode).toBe(0);
    expect(second.exitCode).toBe(0);
    expect(first.stdout).toMatch(/^\S+ icon 单色\n$/u);
    expect(second.stdout).toMatch(/^\S+ icon 单色\n$/u);
    expect(second.stdout.split(' ')[0]).not.toBe(first.stdout.split(' ')[0]);

    const duplicate = await run(root, ['add', '一/icon.svg', '--name', '另一个名字']);
    expect(duplicate).toMatchObject({ exitCode: 0, stderr: '' });
    expect(duplicate.stdout).toBe(first.stdout);

    const longName = `${'a'.repeat(50)}.svg`;
    await writeFile(path.join(root, longName), svg('#333333'));
    const addedLong = await run(root, ['add', longName]);
    expect(addedLong.exitCode).toBe(0);
    expect(addedLong.stdout).toBe(`${addedLong.stdout.split(' ')[0]} ${'a'.repeat(40)} 单色\n`);
  });

  it('改名成功输出一行，不存在的编号报 not_found；移除只在界面做', async () => {
    const root = await workDirectory();
    await writeFile(path.join(root, 'mark.svg'), svg('#111111'));
    const added = await run(root, ['add', 'mark.svg']);
    const id = added.stdout.split(' ')[0] ?? '';

    const renamed = await run(root, ['rename', id, '--name', '新标记']);
    expect(renamed).toMatchObject({ exitCode: 0, stdout: `${id} 新标记 单色\n`, stderr: '', access: expect.objectContaining({
      internalDataAccess: 'write', conversationFiles: 'none',
    }) });
    expect((await run(root, ['list'])).stdout).toBe(`${id} 新标记 单色\n`);

    const missing = await run(root, ['rename', 'no-such-icon', '--name', '新标记']);
    expect(missing).toMatchObject({ exitCode: 1, stdout: '', stderr: 'not_found 找不到这个图标编号\n' });
    expect(await run(root, ['remove', id])).toMatchObject({ exitCode: 2 });
  });

  it('坏文件、目录外的文件、超限 SVG 都是退出码 1 的业务失败，并写清原因和上限', async () => {
    const root = await workDirectory();
    const outside = await workDirectory();
    await writeFile(path.join(outside, 'outside.svg'), svg('#111111'));
    await writeFile(path.join(root, 'notes.txt'), 'not an icon');
    await writeFile(path.join(root, 'broken.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><rect></svg>');
    await writeFile(path.join(root, 'huge.svg'), `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><!--${'a'.repeat(300 * 1024)}--></svg>`);

    expect(await run(root, ['add', 'notes.txt'])).toMatchObject({
      exitCode: 1, stdout: '', stderr: expect.stringMatching(/^unsupported_format /u),
    });
    expect(await run(root, ['add', 'broken.svg'])).toMatchObject({
      exitCode: 1, stdout: '', stderr: expect.stringMatching(/^unreadable /u),
    });
    expect(await run(root, ['add', path.join('..', path.basename(outside), 'outside.svg')])).toMatchObject({
      exitCode: 1, stdout: '', stderr: expect.stringMatching(/^unreadable /u),
    });
    const tooLarge = await run(root, ['add', 'huge.svg']);
    expect(tooLarge).toMatchObject({ exitCode: 1, stdout: '' });
    expect(tooLarge.stderr).toMatch(/^too_large .*256 KB\n$/u);

    expect(formatIconFailure({ status: 'failed', code: 'too_many_pixels', limitPixels: 40_000_000 }))
      .toBe('too_many_pixels 图片超过像素上限 4000 万像素\n');
  });

  it('用法错误退出码 2 并附用法；帮助里有英文说明和移除去处', async () => {
    const root = await workDirectory();
    for (const argv of [
      ['add'], ['add', 'a.svg', 'b.svg'], ['rename'], ['rename', 'id'], ['list', 'extra'], ['unknown'],
      ['add', 'a.svg', '--name', ' '],
    ]) {
      const result = await run(root, argv);
      expect(result, argv.join(' ')).toMatchObject({ exitCode: 2, stdout: '' });
      expect(result.stderr, argv.join(' ')).toContain('linnya icons list [--builtin] [--json]');
    }
    const help = await run(root, ['--help']);
    expect(help).toMatchObject({ exitCode: 0, stderr: '' });
    expect(help.stdout).toContain('Remove icons in the icon picker.');
    const fullHelp = cli.prepare({ argv: ['--help'], invocationId: 'test', conversationRoot: root });
    expect(fullHelp.status === 'completed' && fullHelp.result.stdout).toContain('linnya icons list [--builtin] [--json]');
  });

  it('--builtin lists built-in agent icons by group and supports --json without reading the library', async () => {
    const root = await workDirectory();
    const text = await run(root, ['list', '--builtin']);
    expect(text).toMatchObject({ exitCode: 0, stderr: '', access: expect.objectContaining({
      internalDataAccess: 'none', conversationFiles: 'none',
    }) });
    expect(text.stdout).toContain('work');
    expect(text.stdout).toContain('briefcase');
    expect(text.stdout).toContain('公文包');
    expect(text.stdout).toContain('lightbulb');
    expect(text.stdout).toContain('灯泡');

    const json = await run(root, ['list', '--builtin', '--json']);
    expect(json.exitCode).toBe(0);
    const groups = JSON.parse(json.stdout) as Array<{ id: string; title: string; icons: Array<{ id: string; title: string }> }>;
    expect(groups.find(group => group.id === 'work')?.icons).toContainEqual({ id: 'briefcase', title: '公文包' });
    expect(groups.find(group => group.id === 'study')?.icons).toContainEqual({ id: 'lightbulb', title: '灯泡' });
  });
});

describe('linnya icons preview', () => {
  it('合成一张两倍密度的对照图，单色按浅/深底上色，多色保持原色，并列出文件名', async () => {
    const root = await workDirectory();
    const single = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><rect width="24" height="24" fill="currentColor"/></svg>`;
    const multi = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24">`
      + `<rect x="0" y="0" width="12" height="24" fill="#ff0000"/>`
      + `<rect x="12" y="0" width="12" height="24" fill="#0000ff"/>`
      + `</svg>`;
    await writeFile(path.join(root, 'single.svg'), single);
    await writeFile(path.join(root, 'multi.svg'), multi);

    const result = await run(root, ['preview', 'single.svg', 'multi.svg']);
    expect(result).toMatchObject({
      exitCode: 0, stderr: '', access: expect.objectContaining({
        internalDataAccess: 'none', conversationFiles: 'write',
      }),
    });
    expect(result.stdout.split('\n').slice(0, 3)).toEqual([
      'single.svg 单色',
      'multi.svg 原色',
      expect.stringMatching(/^conversation:\/assets\/icon-preview-\w+\.png/u),
    ]);
    const [previewName] = await readdir(path.join(root, 'assets'));
    const png = await readFile(path.join(root, 'assets', previewName ?? ''));
    const meta = await sharp(png).metadata();
    // 两行：左右各 432 宽、224 高面板，外边距 16、面板间距 16、行距 12。
    expect(meta.width).toBe(912);
    expect(meta.height).toBe(492);
    const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
    let lightTint = 0;
    let darkTint = 0;
    let red = 0;
    let blue = 0;
    for (let index = 0; index + 3 < data.length; index += 4) {
      const redValue = data[index] ?? 0;
      const greenValue = data[index + 1] ?? 0;
      const blueValue = data[index + 2] ?? 0;
      if (redValue === 0x35 && greenValue === 0x68 && blueValue === 0x9f) lightTint += 1;
      if (redValue === 0x8f && greenValue === 0xb8 && blueValue === 0xe6) darkTint += 1;
      if (redValue > 220 && greenValue < 40 && blueValue < 40) red += 1;
      if (blueValue > 220 && redValue < 40 && greenValue < 40) blue += 1;
    }
    expect(info.width).toBe(912);
    expect(lightTint).toBeGreaterThan(0);
    expect(darkTint).toBeGreaterThan(0);
    expect(red).toBeGreaterThan(0);
    expect(blue).toBeGreaterThan(0);
  });

  it('改图后可以再次预览；有一个文件不合格就整条失败，不留下图', async () => {
    const root = await workDirectory();
    await writeFile(path.join(root, 'good.svg'), svg('#111111'));
    await writeFile(path.join(root, 'broken.svg'), '<svg xmlns="http://www.w3.org/2000/svg"><rect');

    const bad = await run(root, ['preview', 'good.svg', 'broken.svg']);
    expect(bad).toMatchObject({ exitCode: 1, stdout: '' });
    expect(bad.stderr).toContain('unreadable');
    expect(bad.stderr).toContain('broken.svg');
    await expect(access(path.join(root, 'assets'))).rejects.toThrow();

    for (let round = 1; round <= 2; round += 1) {
      expect(await run(root, ['preview', 'good.svg'])).toMatchObject({ exitCode: 0, stderr: '' });
      expect(await readdir(path.join(root, 'assets'))).toHaveLength(round);
    }

    for (const argv of [['preview'], ['preview', ...Array.from({ length: 7 }, (_, index) => `${index}.svg`)]]) {
      expect((await run(root, argv)).exitCode).toBe(2);
    }
  });
});
