import { isMacPlatform, isMacUserAgent } from '@/shared/utils/platform';

/**
 * 标准档有没有文件写入边界，决定开启确认框能不能说“在允许范围内创建或修改文件”。
 *
 * 只有 macOS 有：Seatbelt 把命令写入限制在当前对话目录。Windows 只用 Job Object 管进程树，
 * 命令能写当前账户可写的任何位置（见 src/domains/commands/README.md「平台策略」）。
 * 以后 Windows 补上写入边界时要同步改这里，否则确认框会少说能力而不是多说。
 *
 * 渲染层和命令跑在同一台电脑上，复用渲染端统一的平台判断 `@/shared/utils/platform`。
 */
export function standardPermissionLimitsWriteLocations(userAgent?: string): boolean {
  return userAgent === undefined ? isMacPlatform() : isMacUserAgent(userAgent);
}
