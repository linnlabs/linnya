import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compileTemplate, parse } from '@vue/compiler-sfc';
import { expect, test } from 'vitest';
import { createVueSourceMarkerTransform, listVueSourceEntries, sourceMarkerPrefix } from '../functions/vueSourceEntries.mjs';
import interceptDesktopEffects from '../runtime/interceptDesktopEffects.cjs';

test('探索编译和底账使用同一原始 SFC 位置，重复行共享一个入口', () => {
  const root = '/repo';
  const file = 'components/项目行.vue';
  const filename = join(root, file);
  const source = [
    '<script setup>const run = () => {};</script>',
    '<template>',
    '  <div v-for="row in 2" :key="row" @click.stop="run">',
    '    <ActionButton v-if="row" @[event].once="run" v-on="more" />',
    '    <input v-model="value" />',
    '    <span>{{ row }}</span>',
    '  </div>',
    '</template>',
  ].join('\n');
  const { descriptor } = parse(source, { filename });
  const expectedIds = [
    `${file}#/div[1]@on:click`, `${file}#/div[1]/ActionButton[1]@on:*`, `${file}#/div[1]/input[1]@model:default`,
  ];
  const entries = listVueSourceEntries(descriptor.template.ast, file);
  expect(entries.map(entry => entry.id)).toEqual(expectedIds);
  const moved = parse('\n\n' + source.replace('    <input', '    <!-- spacing -->\n\n    <input'), { filename });
  expect(listVueSourceEntries(moved.descriptor.template.ast, file).map(entry => entry.id)).toEqual(expectedIds);
  expect(entries[1].bindings).toMatchObject([
    { directive: 'on', argument: 'event', dynamic: true, modifiers: ['once'] },
    { directive: 'on', argument: null, dynamic: true },
  ]);
  const result = compileTemplate({
    filename, id: 'fixture', source: descriptor.template.content, ast: descriptor.template.ast,
    compilerOptions: { nodeTransforms: [createVueSourceMarkerTransform(root)] },
  });
  expect(result.errors).toEqual([]);
  const markers = [...result.code.matchAll(new RegExp(`"${sourceMarkerPrefix}[a-f0-9]+"[:,] "([^"]+)"`, 'g'))];
  expect([...new Set(markers.map(match => match[1]))].sort()).toEqual([...expectedIds].sort());
  expect(result.code).toContain('onVnodeMounted');
  expect(result.code).toContain('onVnodeUpdated');
});

test('系统调用只写日志，原生文件和消息对话框按取消结束', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'probe-effects-test-'));
  const journal = join(dir, 'effects.jsonl');
  const unexpected = () => { throw new Error('原生调用穿过了探针'); };
  class BrowserWindow { id = 12; }
  class Menu { popup() { unexpected(); } }
  class Notification extends EventEmitter { show() { unexpected(); } }
  const electron = {
    BrowserWindow, Menu, Notification, ipcMain: new EventEmitter(),
    clipboard: { writeText: unexpected },
    shell: { openExternal: unexpected, showItemInFolder: unexpected, openPath: unexpected },
    dialog: { showOpenDialog: unexpected, showSaveDialog: unexpected, showMessageBox: unexpected, showErrorBox: unexpected },
    systemPreferences: { askForMediaAccess: unexpected },
  };
  try {
    interceptDesktopEffects(electron, journal);
    const window = new BrowserWindow();
    await expect(electron.shell.openExternal('https://example.invalid')).resolves.toBeUndefined();
    expect(electron.shell.showItemInFolder('/fixture')).toBeUndefined();
    await expect(electron.shell.openPath('/fixture')).resolves.toBe('');
    await expect(electron.dialog.showOpenDialog(window, { properties: ['openFile'] }))
      .resolves.toEqual({ canceled: true, filePaths: [] });
    await expect(electron.dialog.showSaveDialog({ defaultPath: 'draft.md' })).resolves.toEqual({ canceled: true });
    await expect(electron.dialog.showMessageBox(window, { defaultId: 1, cancelId: 0 }))
      .resolves.toEqual({ response: 0, checkboxChecked: false });
    await expect(electron.dialog.showMessageBox({ defaultId: 0, cancelId: 2 }))
      .resolves.toEqual({ response: 2, checkboxChecked: false });
    expect(electron.dialog.showErrorBox('启动失败', '测试')).toBeUndefined();
    expect(new Menu().popup({ window })).toBeUndefined();
    const notice = new Notification({ body: 'private notification' });
    let closed = false;
    notice.on('close', () => { closed = true; });
    notice.show();
    expect(closed).toBe(true);
    electron.clipboard.writeText('private clipboard');
    electron.ipcMain.emit('linnya-probe:clipboard-effect', {}, 'cut');
    const lines = readFileSync(journal, 'utf8').trim().split('\n').map(line => JSON.parse(line));
    expect(lines.map(line => line.method)).toEqual([
      'shell.openExternal', 'shell.showItemInFolder', 'shell.openPath', 'dialog.showOpenDialog',
      'dialog.showSaveDialog', 'dialog.showMessageBox', 'dialog.showMessageBox', 'dialog.showErrorBox', 'Menu.popup',
      'Notification.show', 'clipboard.writeText', 'renderer.clipboard.cut',
    ]);
    expect(lines[0].args).toEqual(['https://example.invalid']);
    expect(lines[3].args).toEqual([{ windowId: 12 }, { properties: ['openFile'] }]);
    expect(lines[8].args).toEqual([{ window: { windowId: 12 } }]);
    expect(lines.slice(9).map(line => line.args)).toEqual([[], [], []]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
