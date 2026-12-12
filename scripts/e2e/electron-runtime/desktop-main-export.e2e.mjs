import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { acceptance } from '../../development/features/desktop-probe/acceptance/probeAcceptance.mjs';

const directory = await mkdtemp(path.join(tmpdir(), 'linnya-desktop-export-'));
const desktop = acceptance(`desktop-export-${process.pid}`);
const renderer = async expression => (await desktop.run('eval', expression)).value;
const batch = JSON.stringify({ directoryPath: directory, files: [
  { fileName: 'note.md', content: '# 第一份' }, { fileName: 'note.md', content: '# 第二份' },
] });
try {
  await desktop.run('up', '--window', 'hidden');
  const exportBatch = `window.electronAPI.exportFilesToDirectory(${batch})`;
  const denied = await renderer(exportBatch);
  assert.equal(denied.success, false);
  assert.deepEqual(await readdir(directory), []);

  // 隐藏实例只替代需要人点击的系统选择器。目录授权、preload/IPC、重名处理、Chromium PDF 与落盘都走产品路径。
  await desktop.run('eval', '--main', `(() => {
    const { dialog } = require('electron');
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [${JSON.stringify(directory)}] });
    dialog.showSaveDialog = async (_parent, options) => ({ canceled: false, filePath: options.defaultPath });
    return true;
  })()`);
  const chosen = await renderer('window.electronAPI.openDirectoryDialog({})');
  assert.deepEqual(chosen.data.filePaths, [directory]);
  const exported = await renderer(exportBatch);
  assert.equal(exported.success, true, exported.error);
  assert.deepEqual(exported.data.writtenPaths.map(file => path.basename(file)), ['note.md', 'note(1).md']);
  assert.deepEqual(await Promise.all(exported.data.writtenPaths.map(file => readFile(file, 'utf8'))),
    ['# 第一份', '# 第二份']);
  const pdf = await renderer(`window.electronAPI.exportPDF('note.pdf', { htmlContent: '<p>Electron export</p>' })`);
  assert.equal(pdf.success, true, pdf.error);
  assert.equal(pdf.filePath, path.join(directory, 'note.pdf'));
  assert.equal((await readFile(pdf.filePath)).subarray(0, 5).toString(), '%PDF-');

  await desktop.run('eval', '--main', `(() => {
    require('electron').dialog.showSaveDialog = async () => ({ canceled: true, filePath: '' });
    return true;
  })()`);
  assert.deepEqual(await renderer(`window.electronAPI.exportPDF('cancelled.pdf', '<p>cancel</p>')`),
    { success: false, cancelled: true });
  assert.deepEqual((await readdir(directory)).sort(), ['note(1).md', 'note.md', 'note.pdf']);
} finally {
  try {
    await desktop.finish({ clean: true });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
console.log('Desktop export IPC passed: directory authorization, batch write, PDF and cancellation.');
