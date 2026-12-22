import { createRequire } from 'node:module';
import { cp, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { getDefaultCachedTokenizerPort } from '../../../../src/app-hosts/linnya/adapters/runtime-assembly/defaultTokenizerPort';

const require = createRequire(import.meta.url);
const { prunePackagedNodeModules } = require('../prunePackagedNodeModules.cjs') as {
  prunePackagedNodeModules: (input: {
    projectDirectory: string;
    opusTargetPrebuildDirName: string;
  }) => { removedBytes: number; removedFiles: number };
};

const tempRoots: string[] = [];

afterEach(async () => {
  await Promise.all(
    tempRoots.splice(0).map(directory => rm(directory, { recursive: true, force: true })),
  );
});

async function writeFixtureFile(root: string, relativePath: string, content?: string) {
  const fullPath = path.join(root, relativePath);
  await mkdir(path.dirname(fullPath), { recursive: true });
  const resolvedContent =
    content ?? (relativePath.endsWith('package.json') ? '{"name":"fixture","version":"1.0.0"}\n' : 'fixture-content');
  await writeFile(fullPath, resolvedContent, 'utf8');
}

async function createMinimalPackagedNodeModules(opusTarget: string): Promise<string> {
  const projectDirectory = await mkdtemp(path.join(os.tmpdir(), 'linnya-prune-nm-'));
  tempRoots.push(projectDirectory);
  const nm = path.join(projectDirectory, 'node_modules');

  // tiktoken 用真实安装包：精简清单要跟随 Linnkit 的实际加载方式，仿造的文件名单发现不了两者脱节。
  await cp(path.dirname(require.resolve('tiktoken')), path.join(nm, 'tiktoken'), { recursive: true });

  // better-sqlite3
  for (const rel of [
    'better-sqlite3/package.json',
    'better-sqlite3/LICENSE',
    'better-sqlite3/README.md',
    'better-sqlite3/lib/index.js',
    'better-sqlite3/prebuilds/darwin-arm64.node',
    'better-sqlite3/deps/sqlite3/sqlite3.c',
    'better-sqlite3/src/better_sqlite3.cpp',
    'better-sqlite3/binding.gyp',
  ]) {
    await writeFixtureFile(nm, rel);
  }

  // @discordjs/opus
  for (const rel of [
    '@discordjs/opus/package.json',
    '@discordjs/opus/LICENSE',
    '@discordjs/opus/README.md',
    '@discordjs/opus/lib/index.js',
    `@discordjs/opus/prebuild/${opusTarget}/opus.node`,
    '@discordjs/opus/prebuild/electron-v148-napi-v3-darwin-arm64-unknown-unknown/opus.node',
    '@discordjs/opus/deps/opus/configure',
    '@discordjs/opus/src/node-opus.cc',
  ]) {
    await writeFixtureFile(nm, rel);
  }

  // pdfjs-dist
  for (const rel of [
    'pdfjs-dist/package.json',
    'pdfjs-dist/LICENSE',
    'pdfjs-dist/README.md',
    'pdfjs-dist/legacy/build/pdf.mjs',
    'pdfjs-dist/legacy/build/pdf.worker.mjs',
    'pdfjs-dist/legacy/build/pdf.min.mjs',
    'pdfjs-dist/legacy/build/pdf.worker.min.mjs',
    'pdfjs-dist/legacy/build/pdf.d.mts',
    'pdfjs-dist/build/pdf.mjs',
    'pdfjs-dist/web/pdf_viewer.mjs',
    'pdfjs-dist/types/src/pdf.d.ts',
    'pdfjs-dist/cmaps/Adobe-GB1-UCS2.bcmap',
    'pdfjs-dist/iccs/CGATS001Compat-v2-micro.icc',
    'pdfjs-dist/standard_fonts/FoxitSans.pfb',
    'pdfjs-dist/wasm/openjpeg.wasm',
  ]) {
    await writeFixtureFile(nm, rel);
  }

  // @node-rs/jieba
  for (const rel of [
    '@node-rs/jieba/package.json',
    '@node-rs/jieba/LICENSE',
    '@node-rs/jieba/README.md',
    '@node-rs/jieba/index.js',
    '@node-rs/jieba/dict.js',
    '@node-rs/jieba/dict.txt',
    '@node-rs/jieba/idf.txt',
    '@node-rs/jieba/browser.js',
  ]) {
    await writeFixtureFile(nm, rel, rel.endsWith('dict.txt') ? '测试 10 n\n' : undefined);
  }

  // fontkit
  for (const rel of [
    'fontkit/package.json',
    'fontkit/README.md',
    'fontkit/dist/main.cjs',
    'fontkit/dist/module.mjs',
    'fontkit/dist/browser.cjs',
    'fontkit/dist/browser-module.mjs',
    'fontkit/dist/main.cjs.map',
    'fontkit/src/index.js',
  ]) {
    await writeFixtureFile(nm, rel);
  }

  return projectDirectory;
}

describe('prunePackagedNodeModules', () => {
  it('移除编译源码与未使用制品，同时保留全部运行时入口与许可证证据', async () => {
    const opusTarget = 'node-v137-napi-v3-darwin-arm64-unknown-unknown';
    const projectDirectory = await createMinimalPackagedNodeModules(opusTarget);
    const nm = path.join(projectDirectory, 'node_modules');

    const result = prunePackagedNodeModules({
      projectDirectory,
      opusTargetPrebuildDirName: opusTarget,
    });

    expect(result.removedFiles).toBeGreaterThan(10);
    expect(result.removedBytes).toBeGreaterThan(0);

    // 被清理的非运行时路径不存在
    for (const removed of [
      'tiktoken/tiktoken_bg.wasm',
      'tiktoken/encoders/o200k_base.json',
      'tiktoken/lite/tiktoken.js',
      'better-sqlite3/deps',
      'better-sqlite3/src',
      '@discordjs/opus/deps',
      '@discordjs/opus/prebuild/electron-v148-napi-v3-darwin-arm64-unknown-unknown',
      'pdfjs-dist/build',
      'pdfjs-dist/web',
      'pdfjs-dist/legacy/build/pdf.min.mjs',
      '@node-rs/jieba/idf.txt',
      'fontkit/src',
      'fontkit/dist/browser.cjs',
      'fontkit/dist/browser-module.mjs',
    ]) {
      await expect(stat(path.join(nm, removed))).rejects.toThrow();
    }

    // @node-rs/jieba/dict 仍可正常同步读取 dict.txt，不会在 import 时因缺少 idf.txt 抛错
    const jiebaDict = require(path.join(nm, '@node-rs/jieba/dict.js')) as {
      dict: Buffer;
      idf: Buffer;
    };
    expect(jiebaDict.dict.toString('utf8')).toBe('测试 10 n\n');
    expect(() => jiebaDict.idf).toThrow();
  });

  it('精简后的分词包仍能按 Linnkit 的方式加载，计数与 Host 默认估算一致', async () => {
    const opusTarget = 'node-v137-napi-v3-darwin-arm64-unknown-unknown';
    const projectDirectory = await createMinimalPackagedNodeModules(opusTarget);
    prunePackagedNodeModules({ projectDirectory, opusTargetPrebuildDirName: opusTarget });

    const encoders = path.join(projectDirectory, 'node_modules/tiktoken/encoders');
    const packagedRequire = createRequire(path.join(projectDirectory, 'package.json'));
    const { Tiktoken } = packagedRequire('tiktoken/lite') as typeof import('tiktoken/lite');
    const vocabularies = await readdir(encoders);
    expect(vocabularies).toHaveLength(1);
    const vocabulary = JSON.parse(await readFile(path.join(encoders, vocabularies[0]), 'utf8')) as {
      bpe_ranks: string;
      special_tokens: Record<string, number>;
      pat_str: string;
    };
    const encoder = new Tiktoken(vocabulary.bpe_ranks, vocabulary.special_tokens, vocabulary.pat_str);
    const text = '上下文预算还剩 128 项，continue with the next step。';
    expect(encoder.encode_ordinary(text)).toHaveLength(getDefaultCachedTokenizerPort().estimateText(text));
  });

  it('关键运行时文件缺失时立即抛错，不静默放行损坏包', async () => {
    const opusTarget = 'node-v137-napi-v3-darwin-arm64-unknown-unknown';
    const projectDirectory = await createMinimalPackagedNodeModules(opusTarget);
    await rm(path.join(projectDirectory, 'node_modules/tiktoken/lite/tiktoken_bg.wasm'));

    expect(() =>
      prunePackagedNodeModules({
        projectDirectory,
        opusTargetPrebuildDirName: opusTarget,
      }),
    ).toThrow(/tiktoken_bg\.wasm/u);
  });
});
