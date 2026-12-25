import { access, constants, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import type { ScheduledCommand } from '@app/schemas/scheduled-tasks';
import { matchFixedRiskRule, runOwnedCommand } from 'src/domains/commands';
import { prepareMacOsSeatbeltCommandInvocation } from 'src/infra/adapters/command-runtime/macos/seatbelt';
import { createLocalProcessPlatformLauncher } from 'src/infra/adapters/local-process-runtime/production-runtime';
import type { ScheduledCommandPort } from '../../../../application/scheduled-tasks';
import type { CommandRuntimeFacts } from '../definitions/commandRuntimeFacts';
import type { ProjectScriptFolder, ProjectScriptFolders } from './createProjectScriptFolders';

interface CommandHost {
  readonly folders: ProjectScriptFolders;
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

/** 找到这次要启动的东西。保存前和每次运行前用同一套检查，保存时通过的命令才真的跑得起来。 */
async function locate(folder: ProjectScriptFolder, command: ScheduledCommand) {
  const cwd = await realpath(path.resolve(folder.path, command.cwd)).catch(() => undefined);
  if (!cwd || !inside(folder.path, cwd) || !(await stat(cwd)).isDirectory()) return { kind: 'directory_unavailable' } as const;
  // Desktop 的 App Server 本身由随包 Node 启动，不依赖机器 PATH 或用户的 shell 初始化文件。
  const program =
    command.program === 'node' && !process.versions.electron ? process.execPath : command.program;
  const executablePath = path.isAbsolute(program) && (await existingFile(program, constants.X_OK));
  if (!executablePath) return { kind: 'program_unavailable' } as const;
  if (command.entry === undefined) return { kind: 'ready', cwd, executablePath, argv: [...command.args] } as const;
  const entry = await existingFile(path.resolve(cwd, command.entry), constants.R_OK);
  return entry && inside(folder.path, entry)
    ? ({ kind: 'ready', cwd, executablePath, argv: [entry, ...command.args] } as const)
    : ({ kind: 'entry_unavailable' } as const);
}

export function createScheduledCommandPort({ folders, openDataEntry, runtime }: CommandHost): ScheduledCommandPort {
  const { platform, shell_semantics_id: shellSemanticsId } = runtime.shell;
  const launch = createLocalProcessPlatformLauncher(runtime.platformRuntime);

  return {
    scriptFolder: folders.ensure,
    async bind(projectId, command) {
      const folder = await folders.ensure(projectId);
      if (!folder) {
        return { ok: false, code: 'directory_unavailable', message: 'The local folder of this project cannot be opened. Choose it again by editing the project.' };
      }
      const place = await locate(folder, command);
      if (place.kind === 'ready') return { ok: true, command: { ...command, cwd: place.cwd } };
      if (place.kind === 'program_unavailable') {
        return { ok: false, code: place.kind, message: 'The program must be node or the absolute path of an executable file.' };
      }
      const missingEntry = place.kind === 'entry_unavailable';
      const lookedFor = path.resolve(folder.path, command.cwd, (missingEntry && command.entry) || '');
      return { ok: false, code: place.kind, path: lookedFor,
        message: `The ${missingEntry ? 'script must be a readable file' : 'working directory must be an existing folder'} inside ${folder.path} (looked for ${lookedFor})` };
    },
    async execute({ projectId, taskId, runId, permission, command, signal, requestApproval }) {
      const folder = await folders.read(projectId);
      if (!folder) return { kind: 'directory_unavailable' };
      const place = await locate(folder, command);
      if (place.kind !== 'ready') return place;
      const { cwd, executablePath, argv } = place;
      if (command.cwd !== cwd) return { kind: 'directory_unavailable' };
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
                ...(folder.source === 'project'
                  ? { conversationRoot: await folders.managed(projectId), localFolder: folder.path }
                  : { conversationRoot: folder.path }),
                abortSignal: signal,
              })
            : base;
        if (signal.aborted) return { kind: 'interrupted' };
        return await runOwnedCommand({
          launch,
          spec: { ...invocation, cwd },
          signal,
          timeoutMs: command.timeout_seconds * 1000,
        });
      } finally {
        dataEntry?.close();
      }
    },
  };
}
