import type { CommandRiskLexicalSegment } from '../../definitions/commandRiskRule';
import {
  type commandSegmentFacts,
  hasFlag,
  nonOptionArguments,
} from './commandRiskLexicalFacts';

type CommandFacts = ReturnType<typeof commandSegmentFacts>;

/**
 * POSIX Shell 的 rm/rmdir/unlink 删除。macOS 的 zsh 命令与 Windows 上 bash/sh/wsl 展开出的
 * 脚本共用这一条判断，两个平台对同一段 POSIX 脚本必须给出相同的删除结论。
 */
export function isPosixRemoval(
  fact: CommandFacts,
  followingSegment: CommandRiskLexicalSegment | undefined,
): boolean {
  return (fact.executable === 'rm' || fact.executable === 'rmdir' || fact.executable === 'unlink')
    && (
      nonOptionArguments(fact.executableTokens).length > 0
      || fact.originalTokens[0]?.toLocaleLowerCase('en-US') === 'xargs'
      // 未加引号的 $(...) / `...` 被扫描成紧随其后的 substitution 段，删除目标在那里。
      || followingSegment?.separatorBefore === 'substitution'
    )
    && !hasFlag(fact.executableTokens, '--help', '--version');
}

export function isPosixFindDelete(fact: CommandFacts): boolean {
  return fact.executable === 'find' && hasFlag(fact.executableTokens, '-delete');
}
