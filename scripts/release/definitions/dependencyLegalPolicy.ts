import type {
  DependencyLicenseSelection,
  DependencySourceOverride,
  DependencySupplementalEvidenceFile,
} from './packageLegalEvidence';
import type { DependencyPinnedTarballIntegrity } from './sourceDependencyBom';

/**
 * URL tarball 依赖的 integrity。锁文件里有 integrity 时必须与这里一致；锁文件没有时用这里的值。
 * 登记的 URL 不在锁文件里（已升级或移除）时生成失败，避免留下过期的登记。
 */
export const DEPENDENCY_PINNED_TARBALL_INTEGRITIES = [
  {
    tarball: 'https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz',
    packageName: 'xlsx',
    version: '0.20.3',
    integrity:
      'sha512-oLDq3jw7AcLqKWH2AhCpVTZl8mf6X2YReP+Neh0SJUzV/BdZYjth94tG5toiMB1PPrYtxOCfaoUCkvtuH+3AJA==',
    reviewed:
      '2026-11-19 下载该 URL 计算 SHA-512，与此前锁文件曾记录的 integrity 及已发布 THIRD_PARTY_NOTICES 一致',
  },
] as const satisfies readonly DependencyPinnedTarballIntegrity[];

/**
 * 多许可证选择和模糊旧标识只能按精确版本登记。升级后必须重新核对随包文本，
 * 不能只按 package name 继承旧结论。
 */
export const DEPENDENCY_LICENSE_SELECTIONS = [
  {
    packageName: 'elkjs',
    version: '0.12.1',
    declaredExpression: 'EPL-2.0 OR GPL-3.0-or-later',
    selectedExpression: 'EPL-2.0',
    reason: '发布包包含 Eclipse Public License v2.0 全文；使用该分支并保留对应源码与授权告知',
  },
  {
    packageName: '@img/sharp-win32-x64',
    version: '0.35.5',
    declaredExpression: 'Apache-2.0 AND LGPL-3.0-or-later',
    selectedExpression: 'Apache-2.0 AND LGPL-3.0-or-later',
  },
  {
    packageName: 'brotli',
    version: '1.3.3',
    declaredExpression: 'MIT',
    selectedExpression: 'MIT AND Apache-2.0',
    reason:
      'package manifest 声明 MIT，但发布内容 dec/*.js 携带 Google Apache-2.0 版权与授权头；最终 NOTICE 必须同时覆盖两者',
  },
  {
    packageName: 'dompurify',
    version: '3.3.0',
    declaredExpression: '(MPL-2.0 OR Apache-2.0)',
    selectedExpression: 'Apache-2.0',
  },
  {
    packageName: 'dompurify',
    version: '3.4.14',
    declaredExpression: '(MPL-2.0 OR Apache-2.0)',
    selectedExpression: 'Apache-2.0',
  },
  {
    packageName: 'dompurify',
    version: '3.4.17',
    declaredExpression: '(MPL-2.0 OR Apache-2.0)',
    selectedExpression: 'Apache-2.0',
  },
  {
    packageName: 'dompurify',
    version: '3.5.1',
    declaredExpression: '(MPL-2.0 OR Apache-2.0)',
    selectedExpression: 'Apache-2.0',
  },
  {
    packageName: 'duck',
    version: '0.1.12',
    declaredExpression: 'BSD',
    selectedExpression: 'BSD-2-Clause',
  },
  {
    packageName: 'expand-template',
    version: '2.0.3',
    declaredExpression: '(MIT OR WTFPL)',
    selectedExpression: 'MIT',
  },
  {
    packageName: 'json-schema',
    version: '0.4.0',
    declaredExpression: '(AFL-2.1 OR BSD-3-Clause)',
    selectedExpression: 'BSD-3-Clause',
  },
  {
    packageName: 'jszip',
    version: '3.10.1',
    declaredExpression: '(MIT OR GPL-3.0-or-later)',
    selectedExpression: 'MIT',
  },
  {
    packageName: 'jszip',
    version: '3.10.2',
    declaredExpression: '(MIT OR GPL-3.0-or-later)',
    selectedExpression: 'MIT',
  },
  {
    packageName: 'node-forge',
    version: '1.4.0',
    declaredExpression: '(BSD-3-Clause OR GPL-2.0)',
    selectedExpression: 'BSD-3-Clause',
  },
  {
    packageName: 'node-forge',
    version: '1.4.3',
    declaredExpression: '(BSD-3-Clause OR GPL-2.0)',
    selectedExpression: 'BSD-3-Clause',
  },
  {
    packageName: 'node-forge',
    version: '1.4.4',
    declaredExpression: '(BSD-3-Clause OR GPL-2.0)',
    selectedExpression: 'BSD-3-Clause',
  },
  {
    packageName: 'node-forge',
    version: '1.6.0',
    declaredExpression: '(BSD-3-Clause OR GPL-2.0)',
    selectedExpression: 'BSD-3-Clause',
  },
  {
    packageName: 'ot-text-unicode',
    version: '4.0.0',
    declaredExpression: 'ISC',
    selectedExpression: 'MIT',
    reason:
      '发布 manifest 声明 ISC，但同一 registry tarball 的 README 明确给出完整 MIT 授权正文；保留 declared/concluded 差异',
  },
  {
    packageName: 'pako',
    version: '1.0.11',
    declaredExpression: '(MIT AND Zlib)',
    selectedExpression: 'MIT AND Zlib',
  },
  {
    packageName: 'rc',
    version: '1.2.8',
    declaredExpression: '(BSD-2-Clause OR MIT OR Apache-2.0)',
    selectedExpression: 'MIT',
  },
  {
    packageName: 'speakingurl',
    version: '14.0.1',
    declaredExpression: 'BSD',
    selectedExpression: 'BSD-3-Clause',
  },
  {
    packageName: 'type-fest',
    version: '4.41.0',
    declaredExpression: '(MIT OR CC0-1.0)',
    selectedExpression: 'MIT',
  },
] as const satisfies readonly DependencyLicenseSelection[];

/** 上游 manifest 没有 repository/homepage 时，精确登记公开版本页。 */
export const DEPENDENCY_SOURCE_OVERRIDES = [
  {
    packageName: '@isaacs/nonrecursive-glob-match',
    version: '1.1.0',
    source: 'https://www.npmjs.com/package/@isaacs/nonrecursive-glob-match/v/1.1.0',
    reason: '发布包 manifest 未声明 repository/homepage',
  },
  {
    packageName: '@sevinf/maybe',
    version: '0.5.0',
    source: 'https://www.npmjs.com/package/@sevinf/maybe/v/0.5.0',
    reason: '发布包 manifest 未声明 repository/homepage',
  },
  {
    packageName: 'https',
    version: '1.0.0',
    source: 'https://www.npmjs.com/package/https/v/1.0.0',
    reason: '发布包只有 package.json，未声明 repository/homepage',
  },
  {
    packageName: 'markdown-it-ts',
    version: '0.0.3',
    source: 'https://www.npmjs.com/package/markdown-it-ts/v/0.0.3',
    reason: '发布包 manifest 未声明 repository/homepage',
  },
] as const satisfies readonly DependencySourceOverride[];

/** 普通 LICENSE/NOTICE 自动发现；这里只登记另有法律或版本意义的随包文件。 */
export const DEPENDENCY_SUPPLEMENTAL_EVIDENCE_FILES = [
  {
    packageName: '@img/sharp-win32-x64',
    version: '0.35.5',
    relativePath: 'README.md',
    kind: 'notice',
    reason: '记录 Windows 随包 libvips 及其嵌套 native libraries 的许可证声明',
  },
  {
    packageName: '@img/sharp-win32-x64',
    version: '0.35.5',
    relativePath: 'versions.json',
    kind: 'metadata',
    reason: '锁定当前 Windows x64 native runtime 的嵌套组件版本',
  },
  {
    packageName: '@img/sharp-libvips-darwin-arm64',
    version: '1.3.3',
    relativePath: 'README.md',
    kind: 'notice',
    reason: '记录 libvips 及其嵌套 native libraries 的许可证选择',
  },
  {
    packageName: '@img/sharp-libvips-darwin-arm64',
    version: '1.3.3',
    relativePath: 'versions.json',
    kind: 'metadata',
    reason: '锁定当前 macOS arm64 native runtime 的嵌套组件版本',
  },
] as const satisfies readonly DependencySupplementalEvidenceFile[];
