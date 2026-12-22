import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { encodeBackendRegExpLiterals } from '../encodeBackendRegExpLiterals';

describe('后端包中的宽字符正则', () => {
  it('保留原始 pattern、标志、字符类中的斜线、独立匹配状态和除法语义', () => {
    const source = String.raw`(() => {
      const RegExp = null;
      function make(){return/([中/😀]+)\s+\1/giu}
      const first = make();
      const sample = "\u4e2d/\u{1f600} \u4e2d/\u{1f600}";
      return [first.source, first.flags, first.test(sample), first.lastIndex, make().lastIndex,
        /字\/["\\]/u.test('\u5b57/"'), 12 / /中/.test('\u4e2d')];
    })()`;
    const encoded = encodeBackendRegExpLiterals(source);
    expect(encoded).not.toMatch(/[\u0100-\uFFFF]/);
    expect(runInNewContext(encoded)).toEqual(runInNewContext(source));
  });

  it('不改写用户字符串、注释、模板原文或普通正则', () => {
    const code = 'const s = `/中文/u` + "/斜杠/"; /* /注释/ */ const r = /[a-z]/;';
    expect(encodeBackendRegExpLiterals(code)).toBe(code);
  });

  it('插件入口保留行号、授权和模板语义，正文中的正则仍能匹配中文', () => {
    const source = [
      '(() => {',
      '  /** 字段限制',
      '   * 只允许汉字 */',
      '  const valid = /[汉字]+/u;',
      '  const labels = [',
      '    // 中文和表情 😀',
      '    "\\u6c49",',
      '    // 闭括号前的注释',
      '  ];',
      '  return valid.test(labels[0]);',
      '})()',
    ].join('\n');
    const encode = (code: string) => encodeBackendRegExpLiterals(code, { encodeLeadingComments: true });
    const encoded = encode(source);
    expect(encoded).not.toMatch(/[\u0100-\uFFFF]/);
    expect(encoded.split('\n')).toHaveLength(source.split('\n').length);
    expect(runInNewContext(encoded)).toBe(true);
    const raw = [
      '/** Copyright © John */',
      '/** (c) 2026 John */',
      '/** 版权所有 */',
      '/** SPDX-License-Identifier: MIT */',
      '/*! 授权 */',
      '/** @license 许可 */',
      'String.raw`\n// 原始模板\n`',
    ].join('\n');
    expect(encode(raw)).toBe(raw);
  });
});
