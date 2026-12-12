import { baseCliHelp } from './features/usage/baseCliUsage';

const result = baseCliHelp(process.argv.slice(2)) ?? {
  exitCode: 2,
  stdout: '',
  stderr: '请在当前 App 的项目会话中运行数据命令；linnya-base --help 可查看用法。\n',
};
const output = result.exitCode === 0 ? process.stdout : process.stderr;
output.write(result.stdout || result.stderr, async () => {
  if (process.versions.electron) (await import('electron')).app.exit(result.exitCode);
  else process.exitCode = result.exitCode;
});
