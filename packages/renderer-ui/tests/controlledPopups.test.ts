// @vitest-environment jsdom
import path from 'node:path';
import ts from 'typescript';
import { afterEach, describe, expect, it } from 'vitest';
import { containsWithControlledPopups } from '../src';

describe('containsWithControlledPopups', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('recognizes nodes inside the container or inside an expanded aria-controls popup', () => {
    const toolbar = document.createElement('div');
    const insideButton = document.createElement('button');
    insideButton.setAttribute('aria-expanded', 'true');
    insideButton.setAttribute('aria-controls', 'expanded-popup');

    const collapsedButton = document.createElement('button');
    collapsedButton.setAttribute('aria-expanded', 'false');
    collapsedButton.setAttribute('aria-controls', 'collapsed-popup');

    toolbar.append(insideButton, collapsedButton);

    const expandedPopup = document.createElement('div');
    expandedPopup.id = 'expanded-popup';
    const expandedItem = document.createElement('button');
    expandedPopup.append(expandedItem);

    const collapsedPopup = document.createElement('div');
    collapsedPopup.id = 'collapsed-popup';
    const collapsedItem = document.createElement('button');
    collapsedPopup.append(collapsedItem);

    const outside = document.createElement('div');

    document.body.append(toolbar, expandedPopup, collapsedPopup, outside);

    expect(containsWithControlledPopups(toolbar, insideButton)).toBe(true);
    expect(containsWithControlledPopups(toolbar, expandedItem)).toBe(true);
    expect(containsWithControlledPopups(toolbar, collapsedItem)).toBe(false);
    expect(containsWithControlledPopups(toolbar, outside)).toBe(false);
  });

  it('typechecks without DOM.Iterable so downstream DOM-only packages do not hit TS2488', () => {
    const targetFile = path.resolve(
      import.meta.dirname,
      '../src/features/toolbars/functions/controlledPopups.ts',
    );
    const program = ts.createProgram([targetFile], {
      strict: true,
      noEmit: true,
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'],
      types: [],
    });
    const diagnostics = ts.getPreEmitDiagnostics(program, program.getSourceFile(targetFile));
    expect(diagnostics.map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'))).toEqual([]);
  });
});
