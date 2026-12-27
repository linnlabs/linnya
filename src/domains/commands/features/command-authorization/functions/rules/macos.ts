import type {
  CommandRiskExecutionScope,
  CommandRiskLexicalScan,
  CommandRiskRule,
  CommandRiskRuleCatalog,
  CommandRiskRuleMatcher,
} from '../../definitions/commandRiskRule';
import { COMMAND_AUTHORIZATION_MATCHER_REVISION } from '../../definitions/simpleCommand';
import {
  allCommandFacts,
  commandSegmentFacts,
  extractGitSubcommand,
  findOptionValue,
  hasFlag,
  isRemotePath,
  nonOptionArguments,
  takesOperandsBeyondTokens,
} from './commandRiskLexicalFacts';

import { isLinnyaScheduleMutation } from './linnyaScheduleMutation';
import { isPosixFindDelete, isPosixRemoval } from './posixFileDeletion';

const rules = [
  { id: 'macos.persistent-automation.linnya-schedules', platform: 'macos', category: 'persistent_automation', priority: 610, matcher: 'linnya_schedules' },
  { id: 'macos.system-or-disk-impact.disk', platform: 'macos', category: 'system_or_disk_impact', priority: 590, matcher: 'system_disk' },
  { id: 'macos.system-or-disk-impact.power', platform: 'macos', category: 'system_or_disk_impact', priority: 580, matcher: 'system_power' },
  { id: 'macos.system-or-disk-impact.elevation', platform: 'macos', category: 'system_or_disk_impact', priority: 570, matcher: 'system_elevation' },
  { id: 'macos.system-or-disk-impact.service', platform: 'macos', category: 'system_or_disk_impact', priority: 560, matcher: 'system_service' },
  { id: 'macos.delete.rm', platform: 'macos', category: 'delete', priority: 490, matcher: 'delete_rm' },
  { id: 'macos.delete.find-delete', platform: 'macos', category: 'delete', priority: 480, matcher: 'delete_find' },
  { id: 'macos.delete.git-clean', platform: 'macos', category: 'delete', priority: 470, matcher: 'delete_git_clean' },
  { id: 'macos.download-and-execute.remote', platform: 'macos', category: 'download_and_execute', priority: 390, matcher: 'download_execute_remote' },
  { id: 'macos.download-and-execute.package-runner', platform: 'macos', category: 'download_and_execute', priority: 380, matcher: 'download_execute_package_runner' },
  { id: 'macos.external-upload.git-push-force', platform: 'macos', category: 'external_upload', priority: 290, matcher: 'upload_git_push_force' },
  { id: 'macos.external-upload.curl-file', platform: 'macos', category: 'external_upload', priority: 280, matcher: 'upload_curl_file' },
  { id: 'macos.external-upload.remote-copy', platform: 'macos', category: 'external_upload', priority: 270, matcher: 'upload_remote_copy' },
  { id: 'macos.external-upload.git-push', platform: 'macos', category: 'external_upload', priority: 260, matcher: 'upload_git_push' },
  { id: 'macos.move-overwrite-rename.move', platform: 'macos', category: 'move_overwrite_rename', priority: 190, matcher: 'move_macos' },
  { id: 'macos.move-overwrite-rename.force-copy', platform: 'macos', category: 'move_overwrite_rename', priority: 180, matcher: 'overwrite_copy_force' },
] as const satisfies readonly CommandRiskRule[];

export const MACOS_COMMAND_RISK_CATALOG: CommandRiskRuleCatalog = {
  revision: COMMAND_AUTHORIZATION_MATCHER_REVISION,
  platform: 'macos',
  shell_semantics_ids: ['zsh'],
  rules: [...rules],
};

function isCurlFileUpload(tokens: readonly string[]): boolean {
  if (
    findOptionValue({ tokens, shortName: '-T', longName: '--upload-file' })
    || findOptionValue({ tokens, shortName: '-F', longName: '--form' })
  ) return true;
  for (let index = 1; index < tokens.length; index += 1) {
    const token = tokens[index];
    const lower = token.toLocaleLowerCase('en-US');
    if (
      lower === '--data-binary' || lower === '--data' || lower === '-d'
      || lower === '--data-urlencode'
    ) {
      const value = tokens[index + 1];
      if (value?.startsWith('@')) return true;
    }
    if (/^(?:-d|--(?:data|data-binary|data-urlencode)=)@/u.test(token)) return true;
  }
  return false;
}

function isRemoteDownloadExecutable(executable: string): boolean {
  return executable === 'curl' || executable === 'wget';
}

function isShellExecutable(executable: string): boolean {
  return executable === 'sh' || executable === 'bash' || executable === 'zsh';
}

function matchesRemoteDownloadAndExecute(scan: CommandRiskLexicalScan): boolean {
  for (let index = 0; index < scan.segments.length; index += 1) {
    const source = commandSegmentFacts(scan.segments[index], 'macos');
    if (!isRemoteDownloadExecutable(source.executable)) continue;

    const targetSegment = scan.segments[index + 1];
    if (!targetSegment) continue;
    const target = commandSegmentFacts(targetSegment, 'macos');
    if (targetSegment.separatorBefore === 'pipe' && isShellExecutable(target.executable)) {
      return true;
    }

    const outputPath = findOptionValue(source.executable === 'wget'
      ? {
          tokens: source.executableTokens,
          shortName: '-O',
          longName: '--output-document',
        }
      : {
          tokens: source.executableTokens,
          shortName: '-o',
          longName: '--output',
        });
    if (
      targetSegment.separatorBefore === 'chain'
      && outputPath
      && target.executableTokens.includes(outputPath)
      && (
        isShellExecutable(target.executable)
        || target.executableTokens[0] === outputPath
      )
    ) return true;
  }
  return false;
}

const DIRECTORY_CHANGERS = new Set(['cd', 'pushd', 'popd', 'chdir']);
const CONVERSATION_LOCAL_PATH = /^[\p{L}\p{N}._@+=,*?/-]+$/u;

function isConversationLocalPathLiteral(token: string): boolean {
  if (!CONVERSATION_LOCAL_PATH.test(token)) return false;
  if (token.startsWith('/') || token.startsWith('-') || token.endsWith('/')) return false;
  return token.split('/').every(part => part !== '' && part !== '..');
}

/**
 * 本会话工作目录内文件操作豁免的共同前提，rm 与 mv 共用同一份，避免两条规则的限制各自漂移：
 * 裸命令（无 sudo/xargs/env 等 wrapper、无保留字）、整条命令没有命令替换/嵌套脚本和切目录、
 * cwd 真实路径在本会话根之内、选项只在给定集合里、操作数全是不含 .. 的字面相对路径且不以 / 结尾
 * （拒绝变量、引号转义、~、zsh 限定符等，只允许普通文字和通配 * ?）。满足时返回操作数，否则返回 null。
 */
function conversationLocalOperands(
  fact: ReturnType<typeof allCommandFacts>[number],
  scan: CommandRiskLexicalScan,
  scope: CommandRiskExecutionScope | undefined,
  executable: 'rm' | 'mv',
  allowedOptions: RegExp,
): readonly string[] | null {
  if (!scope?.cwdInsideConversationRoot) return null;
  if (fact.executable !== executable || fact.wrappers.length > 0) return null;
  if (fact.originalTokens[0]?.toLocaleLowerCase('en-US') !== executable) return null;
  if (scan.segments.some(segment => segment.separatorBefore === 'substitution')) return null;
  if (allCommandFacts(scan).some(({ executable: name }) => DIRECTORY_CHANGERS.has(name))) return null;
  const operands: string[] = [];
  let endOfOptions = false;
  for (const token of fact.executableTokens.slice(1)) {
    if (!endOfOptions && token === '--') {
      endOfOptions = true;
      continue;
    }
    if (!endOfOptions && token.startsWith('-')) {
      if (!allowedOptions.test(token)) return null;
      continue;
    }
    operands.push(token);
  }
  return operands.every(isConversationLocalPathLiteral) ? operands : null;
}

/**
 * 本会话工作目录里的普通文件删除不需要审批：Agent 先删后写自己建的过程文件，
 * 无人值守时不能卡在审批上。选项只允许 -f/-v：不加 -r 时 rm 删不了目录，遇到符号链接
 * 只删链接本身。任何一条前提不满足仍按删除审批。
 */
function isConversationLocalFileRemoval(
  fact: ReturnType<typeof allCommandFacts>[number],
  scan: CommandRiskLexicalScan,
  scope: CommandRiskExecutionScope | undefined,
): boolean {
  const targets = conversationLocalOperands(fact, scan, scope, 'rm', /^-[fv]+$/u);
  return targets !== null && targets.length > 0;
}

/**
 * 本会话工作目录内的改名/移动与 rm 同口径免审批（Agent 下载后改名、整理自己的过程文件）。
 * 选项只允许 -f/-n/-v。源和目标都受同一组字面路径限制，所以：
 * - 目标已存在会被覆盖：被覆盖的只能是本会话目录内的字面路径，正是 rm 豁免本来就能删的范围，没有放宽风险；
 * - 源或目标末段是符号链接时，mv 改名的是链接本身，和 rm 只删链接一致；
 * - 中间目录或目标目录是指向外部的符号链接时，纯文本判断看不出来，这一点与 rm 豁免相同，
 *   由 macOS 标准档的文件写入沙箱兜住。项目的本地文件夹在标准档可写，沙箱不拦，和脚本里的删除一样认不出来；
 *   Windows 没有写入边界，所以 Windows 的 move/ren 不做这条豁免。
 */
function isConversationLocalMove(
  fact: ReturnType<typeof allCommandFacts>[number],
  scan: CommandRiskLexicalScan,
  scope: CommandRiskExecutionScope | undefined,
): boolean {
  const operands = conversationLocalOperands(fact, scan, scope, 'mv', /^-[fnv]+$/u);
  return operands !== null && operands.length >= 2;
}

export function matchesMacosRiskRule(
  matcher: CommandRiskRuleMatcher,
  scan: CommandRiskLexicalScan,
  scope?: CommandRiskExecutionScope,
): boolean {
  const facts = allCommandFacts(scan);
  switch (matcher) {
    case 'linnya_schedules':
      return facts.some(isLinnyaScheduleMutation);
    case 'delete_rm':
      return facts.some((fact, index) => (
        isPosixRemoval(fact, scan.segments[index + 1])
        && !isConversationLocalFileRemoval(fact, scan, scope)
      ));
    case 'delete_find':
      return facts.some(isPosixFindDelete);
    case 'delete_git_clean':
      return facts.some(({ executable, executableTokens }) => (
        extractGitSubcommand(executable, executableTokens) === 'clean'
        && hasFlag(executableTokens, '-f', '--force')
        && !hasFlag(executableTokens, '-n', '--dry-run')
      ));
    case 'move_macos':
      return facts.some((fact, index) => (
        fact.executable === 'mv'
        && (
          nonOptionArguments(fact.executableTokens).length >= 2
          || takesOperandsBeyondTokens(fact, scan.segments[index + 1])
        )
        && !hasFlag(fact.executableTokens, '--help', '--version')
        && !isConversationLocalMove(fact, scan, scope)
      ));
    case 'overwrite_copy_force':
      return facts.some(({ executable, executableTokens }) => (
        executable === 'cp'
        && hasFlag(executableTokens, '-f', '--force')
        && nonOptionArguments(executableTokens).length >= 2
      ));
    case 'upload_curl_file':
      return facts.some(({ executable, executableTokens }) => (
        executable === 'curl' && isCurlFileUpload(executableTokens)
      ));
    case 'upload_remote_copy':
      return facts.some(({ executable, executableTokens }) => {
        if (executable !== 'scp' && executable !== 'rsync') return false;
        const argumentsWithoutOptions = nonOptionArguments(executableTokens);
        return isRemotePath(
          argumentsWithoutOptions[argumentsWithoutOptions.length - 1] ?? '',
        );
      });
    case 'upload_git_push':
      return facts.some(({ executable, executableTokens }) => (
        extractGitSubcommand(executable, executableTokens) === 'push'
        && !hasFlag(executableTokens, '-n', '--dry-run')
      ));
    case 'upload_git_push_force':
      return facts.some(({ executable, executableTokens }) => (
        extractGitSubcommand(executable, executableTokens) === 'push'
        && hasFlag(executableTokens, '-f', '--force', '--force-with-lease', '--force-if-includes')
        && !hasFlag(executableTokens, '-n', '--dry-run')
      ));
    case 'download_execute_remote':
      return matchesRemoteDownloadAndExecute(scan);
    case 'download_execute_package_runner':
      return facts.some(({ executable, executableTokens }) => (
        (executable === 'npx' && hasFlag(executableTokens, '-y', '--yes'))
        || executable === 'bunx' || executable === 'uvx'
      ));
    case 'system_elevation':
      return facts.some(({ executable, wrappers }) => (
        executable.length > 0
        && (wrappers.includes('sudo') || wrappers.includes('doas'))
      ));
    case 'system_power':
      return facts.some(({ executable, executableTokens }) => (
        executable === 'reboot'
        || (executable === 'shutdown' && !hasFlag(executableTokens, '-c'))
      ));
    case 'system_disk':
      return facts.some(({ executable, executableTokens }) => {
        if (executable === 'mkfs') return true;
        if (executable === 'dd') {
          return executableTokens.some(token => /^of=\/dev\//u.test(token));
        }
        if (executable !== 'diskutil') return false;
        return executableTokens.slice(1).some(token => (
          /^(?:eraseDisk|eraseVolume|partitionDisk|zeroDisk|randomDisk)$/iu.test(token)
        ));
      });
    case 'system_service':
      return facts.some(({ executable, executableTokens }) => (
        executable === 'launchctl'
        && executableTokens.slice(1).some(token => (
          /^(?:bootout|disable|remove|unload)$/iu.test(token)
        ))
      ));
    default:
      return false;
  }
}
