import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Reporter, TestCase } from 'vitest/node';

import {
  TEST_TIME_BUDGET_FILE_VERSION,
  TEST_TIME_BUDGET_NOTICE_RATIO,
  type TestTimeBudgetFile,
  type TestTimeBudgetRecord,
} from './definitions/testTimeBudget';

export interface TestTimeBudgetReporterOptions {
  /** 记录文件写到这个目录；同一轮本地 CI 的所有 Vitest 进程共用。 */
  readonly directory: string;
  /** 测试文件路径相对它记录，临时检出与工作目录里的同一条用例才能对得上。 */
  readonly repositoryRoot: string;
}

/**
 * 只用 Vitest 的公开报告接口：`options.timeout` 是这条用例生效的上限（显式值或配置默认值），
 * `diagnostic().duration` 是实际耗时。不解析终端输出。
 */
export class TestTimeBudgetReporter implements Reporter {
  private readonly options: TestTimeBudgetReporterOptions;
  private readonly records: TestTimeBudgetRecord[] = [];
  private checkedTests = 0;

  constructor(options: TestTimeBudgetReporterOptions) {
    this.options = options;
  }

  onTestCaseResult(testCase: TestCase): void {
    const diagnostic = testCase.diagnostic();
    const timeoutMs = testCase.options.timeout;
    // 跳过的用例没有耗时；上限为 0 表示不限时，没有可比的预算。
    if (!diagnostic || !timeoutMs) return;
    this.checkedTests += 1;
    if (diagnostic.duration < timeoutMs * TEST_TIME_BUDGET_NOTICE_RATIO) return;
    this.records.push({
      file: path.relative(this.options.repositoryRoot, testCase.module.moduleId).split(path.sep).join('/'),
      name: testCase.fullName,
      durationMs: Math.round(diagnostic.duration),
      timeoutMs,
    });
  }

  onTestRunEnd(): void {
    const content: TestTimeBudgetFile = {
      v: TEST_TIME_BUDGET_FILE_VERSION,
      checkedTests: this.checkedTests,
      records: this.records,
    };
    mkdirSync(this.options.directory, { recursive: true });
    // 一次本地 CI 里有多个 Vitest 进程（合并测试、各插件、隔离重跑），按进程分文件，互不覆盖。
    writeFileSync(
      path.join(this.options.directory, `${process.pid}-${Date.now()}.json`),
      `${JSON.stringify(content)}\n`,
    );
  }
}
