// @vitest-environment jsdom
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
});
