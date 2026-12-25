import { access, constants, mkdir, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { matchFixedRiskRule, runOwnedCommand } from 'src/domains/commands';
import type { ProjectLocalFolders } from 'src/domains/projects';
import { prepareMacOsSeatbeltCommandInvocation } from 'src/infra/adapters/command-runtime/macos/seatbelt';
import { createLocalProcessPlatformLauncher } from 'src/infra/adapters/local-process-runtime/production-runtime';
import type { ScheduledCommandPort } from '../../../../application/scheduled-tasks';
import type { CommandRuntimeFacts } from '../definitions/commandRuntimeFacts';

interface CommandHost {
  readonly folders: Pick<ProjectLocalFolders, 'read'>;
  readonly managedRoot: string;
  openDataEntry?(scope: { projectId: string; taskId: string; runId: string; signal: AbortSignal }): {
    readonly environment: Readonly<Record<string, string>>;
    close(): void;
  };
  readonly runtime: Pick<CommandRuntimeFacts, 'platformRuntime' | 'environment'> & {
    shell: Pick<CommandRuntimeFacts['shell'], 'platform' | 'shell_semantics_id'>;
  };
}

function inside(root: string, file: string): boolean {
  const relative = path.relative(root, file);
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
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

export function createScheduledCommandPort({
  folders,
  managedRoot,
  openDataEntry,
  runtime,
}: CommandHost): ScheduledCommandPort {
  const { platform, shell_semantics_id: shellSemanticsId } = runtime.shell;
  const launch = createLocalProcessPlatformLauncher(runtime.platformRuntime);

  async function directory(projectId: string, cwd: string, binding: boolean) {
    const local = await folders.read(projectId);
    if (local && !local.available) return undefined;
    // 只有配置入口可以建立应用管理的工作目录。运行时目录消失必须可见，不能重新建个空目录。
    const selected =
      local?.path ?? path.join(managedRoot, Buffer.from(projectId).toString('base64url'));
    try {
      if (binding && !local) await mkdir(selected, { recursive: true });
      const root = await realpath(selected);
      const target = await realpath(path.resolve(root, cwd));
      if (!inside(root, target) || !(await stat(target)).isDirectory()) return undefined;
      return { root, cwd: target, localFolder: local?.path };
    } catch {
      return undefined;
    }
  }

  return {
    async bindDirectory(projectId, cwd) {
      return (await directory(projectId, cwd, true))?.cwd;
    },
    async execute({ projectId, taskId, runId, permission, command, signal, requestApproval }) {
      const location = await directory(projectId, command.cwd, false);
      if (!location || command.cwd !== location.cwd) return { kind: 'directory_unavailable' };
      // Desktop 的 App Server 本身由随包 Node 启动，不依赖机器 PATH 或用户的 shell 初始化文件。
      const program =
        command.program === 'node' && !process.versions.electron
          ? process.execPath
          : command.program;
      const executablePath =
        path.isAbsolute(program) && (await existingFile(program, constants.X_OK));
      if (!executablePath) return { kind: 'program_unavailable' };
      const argv = [...command.args];
      if (command.entry) {
        const entry = await existingFile(path.resolve(location.cwd, command.entry), constants.R_OK);
        if (!entry || !inside(location.root, entry)) return { kind: 'entry_unavailable' };
        argv.unshift(entry);
      }
      let permissionLevel = permission;
      if (permission !== 'full_access') {
        // 只把程序和参数交给现有规则识别风险，真正启动始终逐项传递参数。
        const risk = matchFixedRiskRule({
          platform,
          shellSemanticsId,
          command: [executablePath, ...argv].join(' '),
          executionScope: { cwdInsideConversationRoot: true },
        });
        if (risk.status === 'unavailable') return { kind: 'permission_denied' };
        if (permission === 'read_only' || risk.status === 'matched') {
          const approved = await requestApproval('standard');
          if (signal.aborted) return { kind: 'interrupted' };
          if (!approved) return { kind: 'approval_rejected' };
          permissionLevel = 'standard';
        }
      }
      const dataEntry = openDataEntry?.({ projectId, taskId, runId, signal });
      try {
        const environment = { ...runtime.environment.entries, ...dataEntry?.environment };
        const base = { executablePath, argv, environment };
        const invocation =
          platform === 'macos'
            ? await prepareMacOsSeatbeltCommandInvocation({
                ...base,
                permissionLevel,
                conversationRoot: location.root,
                localFolder: location.localFolder,
                abortSignal: signal,
              })
            : base;
        if (signal.aborted) return { kind: 'interrupted' };
        return await runOwnedCommand({
          launch,
          spec: { ...invocation, cwd: location.cwd },
          signal,
          timeoutMs: command.timeout_seconds * 1000,
        });
      } finally {
        dataEntry?.close();
      }
    },
  };
}
