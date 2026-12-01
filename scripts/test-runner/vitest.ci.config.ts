import { configDefaults, defineConfig } from 'vitest/config';
import rootConfig from '../../vitest.config';

// 这些用例在一次业务操作中串行启动多个 Node/tsx 进程，和普通测试抢 CPU 会耗尽端到端时限。
const realCliProcessFiles = [
  'apps/linnya-cli/src/__integration-tests__/checkoutConnection.integration.test.ts',
  'apps/linnya-cli/src/__integration-tests__/cliProcess.integration.test.ts',
  'apps/linnya-cli/src/__integration-tests__/commandApprovalsCliProcess.integration.test.ts',
  'apps/linnya-benchmark/src/__integration-tests__/cliProcess.integration.test.ts',
  'src/app-hosts/linnya/adapters/conversation-control-bridge/__tests__/projectCliProcess.integration.test.ts',
  'src/features/skills/__tests__/skillCli.lifecycle.integration.test.ts',
];

// 仅 CI 命令选用这个配置。普通定向测试、插件和测试里启动的其他 Vitest 保持各自的发现范围。
export default defineConfig({
  ...rootConfig,
  test: {
    ...rootConfig.test,
    ...(process.env.LINNYA_CI_REAL_CLI_PROCESSES === '1'
      ? { include: realCliProcessFiles }
      : { exclude: [...(rootConfig.test?.exclude ?? configDefaults.exclude), ...realCliProcessFiles] }),
  },
});
