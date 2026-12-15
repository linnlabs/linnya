import { configDefaults, defineConfig } from 'vitest/config';
import rootConfig from '../../vitest.config';

// 这些用例会启动多个真实的 Node/tsx 进程。逐个启动的，和普通测试抢 CPU 会耗尽自己的端到端时限；
// 同时启动的，会挤得一起运行的普通用例超时。
const realProcessFiles = [
  'apps/linnya-cli/src/__integration-tests__/checkoutConnection.integration.test.ts',
  'apps/linnya-cli/src/__integration-tests__/cliProcess.integration.test.ts',
  'apps/linnya-cli/src/__integration-tests__/commandApprovalsCliProcess.integration.test.ts',
  'apps/linnya-benchmark/src/__integration-tests__/cliProcess.integration.test.ts',
  'src/app-hosts/linnya/adapters/conversation-control-bridge/__tests__/projectCliProcess.integration.test.ts',
  'src/app-hosts/linnya/application/semantic-records/__tests__/semanticRecordContention.sqlite.integration.test.ts',
  'src/features/skills/__tests__/skillCli.lifecycle.integration.test.ts',
];

// 仅 CI 命令选用这个配置。普通定向测试、插件和测试里启动的其他 Vitest 保持各自的发现范围。
export default defineConfig({
  ...rootConfig,
  test: {
    ...rootConfig.test,
    ...(process.env.LINNYA_CI_REAL_CLI_PROCESSES === '1'
      ? { include: realProcessFiles }
      : { exclude: [...(rootConfig.test?.exclude ?? configDefaults.exclude), ...realProcessFiles] }),
  },
});
