import { access, constants, lstat, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import type { ScheduledCommand } from '@app/schemas/scheduled-tasks';
import { matchFixedRiskRule } from 'src/domains/commands';
import type { ScheduledCommandWatchEligibility } from '../../../../application/scheduled-tasks/definitions/folderWatch';
import type { ScheduledTaskRecord } from '../../../../application/scheduled-tasks/definitions/scheduledTaskStore';
import type { ProjectScriptFolder, ProjectScriptFolders } from '../orchestration/createProjectScriptFolders';

export function isPathInside(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

/** 仅允许项目本机根下唯一一级直接子目录：不能是根本身，不能嵌套多级，也不能越界。 */
export function isDirectChildDirectoryPath(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  if (relative === '' || relative === '.' || relative === '..' || path.isAbsolute(relative)) return false;
  if (relative.includes('/') || relative.includes('\\') || relative.includes(path.sep)) return false;
  return path.join(root, relative) === candidate;
}

async function existingFile(file: string, mode: number): Promise<string | undefined> {
  try {
    const target = await realpath(file);
    if (!(await stat(target)).isFile()) return undefined;
    await access(target, mode);
    return target;
  } catch {
    return undefined;
  }
}

/** 逐段检查 `root` 到 `target` 之间不存在软链接，避免替换软链或借中间链接绕过目录边界。 */
async function verifyNoSymlinkSegments(root: string, target: string): Promise<boolean> {
  if (!isPathInside(root, target)) return false;
  try {
    const rootInfo = await lstat(root);
    if (rootInfo.isSymbolicLink() || !rootInfo.isDirectory()) return false;
    const relative = path.relative(root, target);
    if (relative === '') return true;
    const segments = relative.split(path.sep);
    let current = root;
    for (const segment of segments) {
      current = path.join(current, segment);
      const info = await lstat(current);
      if (info.isSymbolicLink()) return false;
    }
    return true;
  } catch {
    return false;
  }
}

export type LocatedScheduledCommand =
  | { readonly kind: 'directory_unavailable' }
  | { readonly kind: 'program_unavailable' }
  | { readonly kind: 'entry_unavailable' }
  | {
      readonly kind: 'ready';
      readonly cwd: string;
      readonly programPath: string;
      readonly executablePath: string;
      readonly entryPath?: string;
      readonly argv: readonly string[];
    };

/**
 * 找到这次要启动的程序、工作目录和入口脚本。
 * 保存前核对、定时执行前核对与目录监听资格检查全部复用此函数，避免规则分叉。
 */
export async function locateScheduledCommand(
  folder: ProjectScriptFolder,
  command: ScheduledCommand,
): Promise<LocatedScheduledCommand> {
  const cwd = await realpath(path.resolve(folder.path, command.cwd)).catch(() => undefined);
  if (!cwd || !isPathInside(folder.path, cwd) || !(await stat(cwd)).isDirectory()) {
    return { kind: 'directory_unavailable' };
  }
  // Desktop 的 App Server 本身由随包 Node 启动，不依赖机器 PATH 或用户的 shell 初始化文件。
  const programPath =
    command.program === 'node' && !process.versions.electron ? process.execPath : command.program;
  const executablePath = path.isAbsolute(programPath) ? await existingFile(programPath, constants.X_OK) : undefined;
  if (!executablePath) return { kind: 'program_unavailable' };
  if (command.entry === undefined) {
    return { kind: 'ready', cwd, programPath, executablePath, argv: [...command.args] };
  }
  const entryPath = await existingFile(path.resolve(cwd, command.entry), constants.R_OK);
  return entryPath && isPathInside(folder.path, entryPath)
    ? { kind: 'ready', cwd, programPath, executablePath, entryPath, argv: [entryPath, ...command.args] }
    : { kind: 'entry_unavailable' };
}

/** 固定风险规则的唯一入口；运行期审批判断与目录监听免审批资格共用同一套结果。 */
export function evaluateScheduledCommandRisk(input: {
  readonly platform: 'macos' | 'windows';
  readonly shellSemanticsId: string;
  readonly executablePath: string;
  readonly argv: readonly string[];
}) {
  // 只把程序和参数交给现有规则识别风险，真正启动始终逐项传递参数。
  return matchFixedRiskRule({
    platform: input.platform,
    shellSemanticsId: input.shellSemanticsId,
    command: [input.executablePath, ...input.argv].join(' '),
    executionScope: { cwdInsideConversationRoot: true },
  });
}

/**
 * 核对命令任务是否满足目录监听的全部安全与路径资格：
 * 1) 标准权限且不命中固定风险规则（无需逐次审批）；
 * 2) 项目已登记可用本机文件夹，cwd 为其根下唯一一级真实子目录（非软链、非根、非多级）；
 * 3) 入口必填且位于同一项目本机文件夹内、cwd 之外，且链路不含软链；
 * 4) 启动程序不在 cwd 内（若位于项目文件夹内亦不得为软链）。
 */
export async function checkScheduledCommandWatchEligibility(input: {
  readonly folders: ProjectScriptFolders;
  readonly projectId: string;
  readonly command: ScheduledCommand;
  readonly permission: ScheduledTaskRecord['permission_level'];
  readonly platform: 'macos' | 'windows';
  readonly shellSemanticsId: string;
}): Promise<ScheduledCommandWatchEligibility> {
  if (input.permission !== 'standard') {
    return { eligible: false, reason: 'Folder watching requires standard permission.' };
  }
  if (input.command.entry === undefined) {
    return { eligible: false, reason: 'Folder watching requires an entry script outside the watched directory.' };
  }

  const folder = await input.folders.read(input.projectId);
  if (!folder || folder.source !== 'project') {
    return { eligible: false, reason: 'Folder watching requires an available local folder registered on the project.' };
  }
  const canonicalRoot = await realpath(folder.path).catch(() => undefined);
  if (canonicalRoot !== folder.path || !(await verifyNoSymlinkSegments(folder.path, folder.path))) {
    return { eligible: false, reason: 'Folder watching requires an available local folder registered on the project.' };
  }

  const place = await locateScheduledCommand(folder, input.command);
  if (place.kind === 'directory_unavailable') {
    return { eligible: false, reason: 'Watched working directory is unavailable.' };
  }
  if (place.kind === 'program_unavailable') {
    return { eligible: false, reason: 'The command program is unavailable.' };
  }
  if (place.kind === 'entry_unavailable' || place.entryPath === undefined) {
    return { eligible: false, reason: 'The entry script is unavailable or outside the project local folder.' };
  }

  // 与运行期一致：cwd 必须与保存时的真实路径完全一致，且必须是项目根下唯一一级真实子目录。
  if (
    input.command.cwd !== place.cwd
    || !isDirectChildDirectoryPath(folder.path, place.cwd)
    || !(await verifyNoSymlinkSegments(folder.path, input.command.cwd))
  ) {
    return { eligible: false, reason: 'Watched working directory must be a direct real subdirectory of the project local folder.' };
  }

  const resolvedEntryRaw = path.resolve(place.cwd, input.command.entry);
  if (isPathInside(place.cwd, resolvedEntryRaw) || isPathInside(place.cwd, place.entryPath)) {
    return { eligible: false, reason: 'The entry script must be outside the watched working directory.' };
  }
  if (!(await verifyNoSymlinkSegments(folder.path, resolvedEntryRaw))) {
    return { eligible: false, reason: 'The entry script must be a real file inside the project local folder and outside the watched directory.' };
  }

  const resolvedProgramRaw = path.resolve(place.programPath);
  if (isPathInside(place.cwd, resolvedProgramRaw) || isPathInside(place.cwd, place.executablePath)) {
    return { eligible: false, reason: 'The command program cannot be inside the watched working directory.' };
  }
  if (isPathInside(folder.path, resolvedProgramRaw) && !(await verifyNoSymlinkSegments(folder.path, resolvedProgramRaw))) {
    return { eligible: false, reason: 'The command program inside the project local folder cannot be a symlink.' };
  }

  const risk = evaluateScheduledCommandRisk({
    platform: input.platform,
    shellSemanticsId: input.shellSemanticsId,
    executablePath: place.executablePath,
    argv: place.argv,
  });
  if (risk.status !== 'not_matched') {
    return { eligible: false, reason: 'Folder watching requires a command that runs without per-run approval.' };
  }

  return { eligible: true, directory: place.cwd };
}
