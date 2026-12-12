import path from 'node:path';
import type { LocalFileLinksAdmission, LocalFileLinksDialogLocale } from '@app/schemas';
import type { MessageBoxOptions } from 'electron';

const VISIBLE_PATHS = 8;

function commonParent(filePaths: readonly string[], paths: path.PlatformPath) {
  const [first, ...rest] = filePaths;
  let folder = paths.dirname(first);
  const root = paths.parse(first).root;
  // 逐目录比较，避免把同名开头的相邻目录当成同一个目录。
  while (paths.relative(root, folder) !== '') {
    if (rest.every(file => {
      const relative = paths.relative(folder, paths.dirname(file));
      return relative !== '..' && !relative.startsWith('..' + paths.sep) && !paths.isAbsolute(relative);
    })) return folder;
    folder = paths.dirname(folder);
  }
  return undefined;
}

export function describeLocalFileLinksConfirmation(
  filePaths: readonly string[],
  plugin: LocalFileLinksAdmission,
  locale: LocalFileLinksDialogLocale,
  platform: NodeJS.Platform,
): MessageBoxOptions {
  const chinese = locale === 'zh-CN';
  const windows = platform === 'win32';
  const name = plugin.localizedNames?.[locale] ?? plugin.name;
  const count = filePaths.length;
  const lines = filePaths.slice(0, VISIBLE_PATHS);
  if (count > VISIBLE_PATHS) {
    const more = count - VISIBLE_PATHS;
    const folder = commonParent(filePaths, windows ? path.win32 : path.posix);
    if (chinese) {
      lines.push('……以及另外 ' + more + ' 个' + (folder ? '，都在 ' + folder + ' 里' : ''));
    } else {
      lines.push('…and ' + more + ' more' + (folder ? ' in ' + folder : ''));
    }
  }
  const fileManager = windows ? 'File Explorer' : 'Finder';
  const note = chinese
    ? '文件只会在你点击时打开或在' + (windows ? '文件资源管理器' : '访达') + '中显示。'
    : 'Files open or show in ' + fileManager + ' only when you click them.';
  return {
    type: 'question',
    buttons: chinese ? ['取消', '允许'] : ['Cancel', 'Allow'],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
    message: chinese
      ? '允许“' + name + '”检查和打开' + (count === 1 ? '这个本机文件？' : '这 ' + count + ' 个本机文件？')
      : 'Allow “' + name + '” to check and open ' +
        (count === 1 ? 'this file' : 'these ' + count + ' files') + ' on your computer?',
    detail: [...lines, '', note].join('\n'),
  };
}
