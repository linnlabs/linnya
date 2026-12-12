import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { listGitFiles } from '../../../../source-analysis/listGitFiles.mjs';
import { repoRoot } from '../definitions/probeContract.mjs';
import { readProbeSourceLedger } from './probeSourceLedger.mjs';

const menuSources = {
  'workspace-project': 'apps/renderer/domains/workspace/ui/sidebar/functions/projectMenuModel.ts',
  'workspace-node': 'apps/renderer/domains/workspace/ui/sidebar/functions/nodeContextMenuModel.ts',
};
const pilotSources = {
  sidebar: /\/sidebar\/|\/select-menu\//,
  overview: /\/project-overview\/|\/select-menu\//,
  settings: /\/settings\/|\/model-configuration\/|\/select-menu\//,
};
// 这些动态菜单不在 Vue 模板上绑定单个删除按钮，必须从选项值判定。保留原来的模板分母。
const destructiveMenus = {
  sidebar: ['menu:workspace-project:delete', 'menu:workspace-node:delete', 'menu:sidebar:delete'],
  overview: ['menu:overview-conversation:delete', 'menu:overview-saved-filter:remove'],
  settings: [],
};

function readProperties(file, visit) {
  const source = ts.createSourceFile(file, readFileSync(join(repoRoot, file), 'utf8'), ts.ScriptTarget.Latest, true);
  function walk(node) {
    if (ts.isPropertyAssignment(node) && (ts.isIdentifier(node.name) || ts.isStringLiteralLike(node.name))) {
      let expression = node.initializer;
      while (ts.isAsExpression(expression) || ts.isParenthesizedExpression(expression) || ts.isSatisfiesExpression(expression)) {
        expression = expression.expression;
      }
      if (ts.isStringLiteralLike(expression)) {
        const { line } = source.getLineAndCharacterOfPosition(node.name.getStart(source));
        visit(node.name.text, expression.text, line + 1);
      }
    }
    ts.forEachChild(node, walk);
  }
  walk(source);
}

export function readPilotInventory(pilot) {
  const match = pilotSources[pilot];
  const { entries } = readProbeSourceLedger();
  const expected = entries.filter(entry => match.test(entry.file)).map(entry => ({ ...entry, provenance: 'source' }));
  if (pilot === 'sidebar') {
    for (const [menu, file] of Object.entries(menuSources)) {
      const values = new Map();
      readProperties(file, (key, value, line) => { if (key === 'value') values.set(value, line); });
      for (const [value, line] of values) expected.push({
        id: `menu:${menu}:${value}`, file, line, provenance: 'menu',
      });
    }
    for (const value of ['move-to-project:*', 'new-document:*']) {
      expected.push({ id: `menu:workspace-node:${value}`, file: menuSources['workspace-node'], provenance: 'menu-family' });
    }
  }
  for (const id of destructiveMenus[pilot]) {
    const source = expected.find(entry => entry.id === id);
    if (source) source.destructive = true;
    else expected.push({ id, provenance: 'menu', destructive: true });
  }
  return expected;
}

export function scanDiagnosticCopy() {
  const files = listGitFiles(['--cached', '--others', '--exclude-standard', '--', '*MessageCatalog.ts'], { cwd: repoRoot });
  const destinations = [
    ['log', /(?:日志|\blogs?\b)/iu], ['console', /(?:控制台|\bconsole\b)/iu],
    ['diagnostics', /(?:诊断|\bdiagnostics?\b)/iu],
  ];
  const directives = /打开|查看|查阅|前往|检查|复制|导出|go to|see |check |inspect |open |view |copy |export /iu;
  const results = [];
  for (const file of [...new Set(files)].sort()) {
    readProperties(file, (key, text, line) => {
      if (!directives.test(text)) return;
      const references = destinations.filter(([, pattern]) => pattern.test(text)).map(([id]) => id);
      if (references.length) results.push({ file, line, key, text, references });
    });
  }
  return results;
}
