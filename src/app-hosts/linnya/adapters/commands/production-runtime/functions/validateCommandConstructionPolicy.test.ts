import { describe, expect, it } from 'vitest';

import { resolveLinnyaCommandConstructionPolicy } from './resolveLinnyaCommandConstructionPolicy';
import { validateCommandConstructionPolicy } from './validateCommandConstructionPolicy';

describe('validateCommandConstructionPolicy', () => {
  // 输入用系统真实会报告的数值：标称内存的一部分会被固件和显卡预留。
  it.each([
    { machine: '4 GiB 虚拟机', reportedGibibytes: 3.9, expected: 4 },
    { machine: '8 GiB Windows', reportedGibibytes: 7.7, expected: 4 },
    { machine: '16 GiB Windows', reportedGibibytes: 15.8, expected: 8 },
    { machine: '32 GiB Mac', reportedGibibytes: 32, expected: 16 },
    { machine: '128 GiB 工作站', reportedGibibytes: 128, expected: 16 },
  ])('$machine 同时最多运行 $expected 条命令', ({ reportedGibibytes, expected }) => {
    const policy = validateCommandConstructionPolicy(
      resolveLinnyaCommandConstructionPolicy(reportedGibibytes * 1_024 ** 3),
    );
    expect(policy.maximumActiveExecutions).toBe(expected);
  });

  it('接受实验冻结后的正整数事实并返回不可变副本', () => {
    const input = {
      defaultHardTimeoutMs: 120_000,
      maximumHardTimeoutMs: 600_000,
      maximumActiveExecutions: 8,
    };
    const validated = validateCommandConstructionPolicy(input);

    expect(validated).toEqual(input);
    expect(validated).not.toBe(input);
    expect(Object.isFrozen(validated)).toBe(true);
  });

  it('拒绝非正整数和默认值超过最大值', () => {
    expect(() => validateCommandConstructionPolicy({
      defaultHardTimeoutMs: 0,
      maximumHardTimeoutMs: 600_000,
      maximumActiveExecutions: 8,
    })).toThrow('construction policy is invalid');
    expect(() => validateCommandConstructionPolicy({
      defaultHardTimeoutMs: 700_000,
      maximumHardTimeoutMs: 600_000,
      maximumActiveExecutions: 8,
    })).toThrow('construction policy is invalid');
    expect(() => validateCommandConstructionPolicy({
      defaultHardTimeoutMs: 120_000,
      maximumHardTimeoutMs: 600_000,
      maximumActiveExecutions: 1.5,
    })).toThrow('construction policy is invalid');
  });
});
