import * as path from 'node:path';
import { pathToFileURL } from 'node:url';

import { ROOT_NOTICE_TARGET } from '../definitions/sourceDependencyBom';
import {
  AI_SDK_NOTICE_FILE_NAME,
  validateAiSdkThirdPartyNotice,
} from '../functions/aiSdkThirdPartyNotice';
import { buildSourceDependencyBom } from './generateSourceDependencyBom';

export function collectThirdPartyNoticeProblems(rootDir: string) {
  // 基准固定在仓库约定的平台，不能从待验文件读取 Target，否则改错文件头反而能跳过门禁。
  const target = `${process.platform}/${process.arch}`;
  if (target !== ROOT_NOTICE_TARGET) {
    console.log(
      `跳过 ${AI_SDK_NOTICE_FILE_NAME} 全文比对。当前为 ${target}，可选依赖与基准 ${ROOT_NOTICE_TARGET} 不同。仍检查跨平台发布要求。`
    );
    return validateAiSdkThirdPartyNotice(rootDir, undefined);
  }
  const { notice } = buildSourceDependencyBom(rootDir);
  console.log(`按 ${target} 生产依赖图比对 ${AI_SDK_NOTICE_FILE_NAME} 全文。`);
  return validateAiSdkThirdPartyNotice(rootDir, notice);
}

export function verifyAiSdkThirdPartyNotice(rootDir: string): void {
  const problems = collectThirdPartyNoticeProblems(rootDir);
  if (problems.length === 0) {
    console.log('第三方 NOTICE 与安装包资源声明检查通过。');
    return;
  }
  console.error('第三方发布 NOTICE 检查失败：');
  for (const problem of problems) console.error(`- ${problem.path}: ${problem.message}`);
  process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  verifyAiSdkThirdPartyNotice(path.resolve(process.cwd()));
}
