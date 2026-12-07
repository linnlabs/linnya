import { baseCliUsage } from './features/usage/baseCliUsage';

const result = baseCliUsage(process.argv.slice(2));
const output = result.exitCode === 0 ? process.stdout : process.stderr;
output.write(result.stdout || result.stderr, async () => {
  if (process.versions.electron) (await import('electron')).app.exit(result.exitCode);
  else process.exitCode = result.exitCode;
});
