import { answerFromUsage } from './features/usage/baseCliUsage';

const answer = answerFromUsage(process.argv.slice(2));
const exitCode = answer && 'help' in answer ? 0 : 2;
const output = exitCode === 0 ? process.stdout : process.stderr;
const text =
  answer && 'help' in answer
    ? answer.help
    : `${answer?.unknown ?? '请在当前 App 的项目会话中运行数据命令；linnya base --help 可查看用法。'}\n`;
output.write(text, async () => {
  if (process.versions.electron) (await import('electron')).app.exit(exitCode);
  else process.exitCode = exitCode;
});
