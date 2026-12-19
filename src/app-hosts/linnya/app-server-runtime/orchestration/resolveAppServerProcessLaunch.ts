import path from 'node:path';
import { mkdir } from 'node:fs/promises';

import headlessNodeRuntimeCatalogSource from '../../../../../config/headless-node-runtime.json';
import {
  APP_SERVER_BOOTSTRAP_SCHEMA_VERSION,
  encodeAppServerBootstrap,
  type AppServerBackendConfiguration,
} from '../../app-server-bootstrap';
import type { BackendBootstrapFacts } from '../../backend-runtime';
import type { HostProcessEnvironment } from '../../../../infra/adapters/command-runtime/environment';
import type { AppServerProcessLaunch } from '../../../../infra/adapters/app-server-process';
import {
  parseHeadlessNodeRuntimeCatalog,
  resolveHeadlessNodeRuntime,
} from '../../../../infra/adapters/headless-node-runtime';
import { resolveLocalProcessPlatformRuntime } from '../../../../infra/adapters/local-process-runtime/production-runtime';
import { createAppServerProcessEnvironment } from '../functions/createAppServerProcessEnvironment';
import type { ResolvedAppServerProcessLaunch } from '../definitions/resolvedAppServerProcessLaunch';

export async function resolveAppServerProcessLaunch(input: {
  readonly hostKind: 'desktop' | 'cli_runtime';
  readonly backendConfiguration: AppServerBackendConfiguration;
  readonly backendFacts: BackendBootstrapFacts;
  readonly commandHostEnvironment: HostProcessEnvironment;
  readonly textMeasurement: {
    readonly useBrowserPretext: boolean;
    readonly useHarfBuzz: boolean;
    readonly availability:
      | { readonly available: true }
      | { readonly available: false; readonly reason: string };
  };
  readonly processEnvironment: NodeJS.ProcessEnv;
  readonly commandApprovalPresenter: { readonly available: boolean };
  readonly externalCommandApproval: { readonly allowed: boolean };
}): Promise<ResolvedAppServerProcessLaunch> {
  const runtimeDirectory = path.join(
    input.backendFacts.packaged
      ? input.backendFacts.resourcesPath
      : path.join(input.backendFacts.runtimePathRoots.developmentRoot, 'extraResources'),
    'headless-node-runtime',
    input.backendFacts.platform,
    input.backendFacts.architecture,
  );
  const headlessNode = await resolveHeadlessNodeRuntime({
    catalog: parseHeadlessNodeRuntimeCatalog(headlessNodeRuntimeCatalogSource),
    runtimeDirectory,
    platform: input.backendFacts.platform,
    architecture: input.backendFacts.architecture,
    verifyPreparedExecutableIntegrity: !input.backendFacts.packaged,
  });
  const localProcessPlatformRuntime = await resolveLocalProcessPlatformRuntime({
    platform: input.backendFacts.platform,
    architecture: input.backendFacts.architecture,
    applicationVersion: input.backendFacts.applicationVersion,
    applicationExecutablePath: input.backendFacts.applicationExecutablePath,
    resourcesPath: input.backendFacts.resourcesPath,
    packaged: input.backendFacts.packaged,
    hostEnvironment: input.commandHostEnvironment.entries,
  });
  const entryPath = path.join(
    input.backendFacts.mainBundleDirectory,
    'app-server-entry.cjs',
  );
  // 首次安装尚无业务数据目录；必须由 Host 在 spawn 前创建，不能等 child 自己初始化 cwd。
  if (input.backendFacts.packaged) {
    await mkdir(input.backendFacts.runtimePathRoots.appDataRoot, { recursive: true, mode: 0o700 });
  }

  const launch: AppServerProcessLaunch = Object.freeze({
    executablePath: headlessNode.executablePath,
    entryPath,
    workingDirectory: input.backendFacts.packaged
      ? input.backendFacts.runtimePathRoots.appDataRoot
      : input.backendFacts.runtimePathRoots.developmentRoot,
    environment: createAppServerProcessEnvironment(input.processEnvironment, input.backendFacts.platform),
    bootstrapBytes: encodeAppServerBootstrap({
      schema_version: APP_SERVER_BOOTSTRAP_SCHEMA_VERSION,
      host_kind: input.hostKind,
      host_process: { pid: process.pid },
      backend_configuration: input.backendConfiguration,
      backend_facts: input.backendFacts,
      command_host_environment: input.commandHostEnvironment,
      headless_node_executable_path: headlessNode.executablePath,
      local_process_platform_runtime: localProcessPlatformRuntime,
      host_capabilities: {
        command_approval_presenter: {
          available: input.commandApprovalPresenter.available,
        },
        external_command_approval: {
          allowed: input.externalCommandApproval.allowed,
        },
      },
      text_measurement: {
        use_browser_pretext: input.textMeasurement.useBrowserPretext,
        use_harfbuzz: input.textMeasurement.useHarfBuzz,
        worker_availability: input.textMeasurement.availability,
      },
    }),
  });
  return Object.freeze({ launch, localProcessPlatformRuntime });
}
