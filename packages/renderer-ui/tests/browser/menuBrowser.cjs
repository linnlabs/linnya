const assert = require('node:assert/strict');
const { app, BrowserWindow } = require('electron');
const { writeFile } = require('node:fs/promises');
const [url, runtime] = process.argv.slice(2);
app.setPath('userData', runtime);
app.commandLine.appendSwitch('disable-renderer-backgrounding');

async function run() {
  await app.whenReady();
  const window = new BrowserWindow({
    width: 900,
    height: 600,
    show: false,
    webPreferences: { backgroundThrottling: false, nodeIntegration: false, contextIsolation: true },
  });
  window.webContents.on('console-message', details => {
    if (details.level === 'error') console.error(details.message);
  });
  const evaluate = source =>
    window.webContents.executeJavaScript(source, true).catch(error => {
      throw new Error(
        `Browser evaluation failed: ${source}: ${error?.message ?? JSON.stringify(error)}`
      );
    });
  const settle = () => evaluate('window.menuFixture.settle()');
  const snapshot = () => evaluate('window.menuFixture.snapshot()');
  const mount = async options => {
    await evaluate(`window.menuFixture.mount(${JSON.stringify(options)})`);
    window.webContents.focus();
  };
  const press = async keyCode => {
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode });
    if (keyCode === 'Space') window.webContents.sendInputEvent({ type: 'char', keyCode: ' ' });
    if (keyCode === 'ENTER') window.webContents.sendInputEvent({ type: 'char', keyCode: '\r' });
    window.webContents.sendInputEvent({ type: 'keyUp', keyCode });
    await settle();
  };
  const focus = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).focus()`);
  const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const hover = selector =>
    evaluate(
      `document.querySelector(${JSON.stringify(selector)}).dispatchEvent(new MouseEvent('mouseenter'))`
    );
  function withinViewport(state) {
    for (const panel of state.panels) {
      assert(panel.top >= 0 && panel.bottom <= state.viewport.height + 1, JSON.stringify(state));
      assert(panel.left >= 0 && panel.right <= state.viewport.width + 1, JSON.stringify(state));
    }
  }
  await window.loadURL(url);
  await evaluate(
    'new Promise(resolve => { const ready = () => window.menuFixture ? resolve() : requestAnimationFrame(ready); ready(); })'
  );

  for (const manual of [true, false]) {
    for (const theme of ['light', 'dark', 'moon-blue']) {
      for (const position of [
        { x: 20, y: 20 },
        { x: 690, y: 380 },
      ]) {
        await mount({ manual, theme, ...position, count: theme === 'dark' ? 171 : 170 });
        await focus('.custom-select__options .select-option');
        await press('RIGHT');
        let state = await snapshot();
        assert.equal(state.activeText, 'Option 0');
        assert.equal(state.panels.length, 1);
        assert(state.panels[0].scrollHeight > state.panels[0].clientHeight);
        withinViewport(state);
        await press('END');
        state = await snapshot();
        assert.equal(state.activeText, theme === 'dark' ? 'Option 170' : 'Option 169');
        assert(state.panels[0].activeVisible);
        await press('HOME');
        assert.equal((await snapshot()).activeText, 'Option 0');
        await press('LEFT');
        assert.equal((await snapshot()).panels.length, 0);
        await press('RIGHT');
        await press('END');
        await press('ENTER');
        assert.deepEqual((await snapshot()).selections, [theme === 'dark' ? 'row-170' : 'row-169']);
      }
    }

    // 快速关闭或切换发生在真实 rAF 前，不得留下迟到焦点。
    await mount({ manual });
    await evaluate(`(() => {
      const first = document.querySelector('.custom-select__options .select-option');
      first.focus();
      first.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      document.querySelector('.custom-select__options .select-option:nth-of-type(2)').dispatchEvent(new MouseEvent('mouseenter'));
    })()`);
    await settle();
    assert.equal((await snapshot()).activeText, 'Long list');
    assert(
      await evaluate(
        "document.querySelector('.custom-select__submenu').textContent.includes('Short child')"
      )
    );
    await click('.custom-select__submenu .select-option');
    await settle();
    assert.deepEqual((await snapshot()).selections, ['short']);
    await mount({ manual });
    await evaluate(`(() => {
      const first = document.querySelector('.custom-select__options .select-option');
      first.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      first.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    })()`);
    await settle();
    assert.equal((await snapshot()).panels.length, 0);

    // 原生滚轮必须实际移动列表；末项只提交一次，滚动链不带动页面。
    await mount({ manual });
    await hover('.custom-select__options .select-option');
    await settle();
    let state = await snapshot();
    assert.equal(state.activeInSubmenu, false);
    const panel = state.panels[0];
    const wheel = async deltaY => {
      window.webContents.sendInputEvent({
        type: 'mouseWheel',
        x: Math.round(panel.left + 50),
        y: Math.round(panel.top + 50),
        deltaY,
        deltaX: 0,
        hasPreciseScrollingDeltas: true,
      });
      await settle();
    };
    await wheel(-1600);
    assert((await snapshot()).panels[0].scrollTop > 0);
    await wheel(-99999);
    state = await snapshot();
    assert(
      state.panels[0].scrollTop + state.panels[0].clientHeight >= state.panels[0].scrollHeight - 1
    );
    assert.equal(state.scrollY, 0);
    await click('.custom-select__submenu .select-option:last-child');
    await settle();
    assert.deepEqual((await snapshot()).selections, ['row-169']);

    // 父列表滚动／resize 后二级跟随；父项消失关闭后代。
    await mount({ manual, selectedIndex: 80 });
    await focus('.custom-select__options .select-option');
    await press('RIGHT');
    assert((await snapshot()).activeText.startsWith('Option 80'));
    await press('RIGHT');
    state = await snapshot();
    assert.equal(state.panels.length, 2);
    assert.equal(state.activeText, 'Setting 0');
    withinViewport(state);
    window.setContentSize(700, 480);
    await settle();
    state = await snapshot();
    withinViewport(state);
    assert.equal(state.panels.length, 2);
    await press('END');
    assert.equal((await snapshot()).activeText, 'Setting 170');
    await press('ESCAPE');
    assert((await snapshot()).activeText.startsWith('Option 80'));
    // Enter 原生激活父项仍须留在菜单内部（Teleport 与 manual 一致）。
    await press('ENTER');
    assert.equal((await snapshot()).activeText, 'Setting 0');
    await press('ESCAPE');
    await press('Space');
    assert.equal((await snapshot()).activeText, 'Setting 0');
    await evaluate(
      "document.querySelector('.custom-select__submenu:not(.custom-select__submenu--nested)').scrollTop = 0"
    );
    await settle();
    assert.equal((await snapshot()).panels.length, 1);
    window.setContentSize(900, 600);

    await mount({ manual });
    await hover('.custom-select__options .select-option:nth-of-type(3)');
    await settle();
    await click('.panel-item-value');
    assert.equal((await snapshot()).panelClicks, 1);
    assert.equal((await snapshot()).panels[0].overflowY, 'visible');
    await hover('.custom-select__options .select-option:nth-of-type(4)');
    await settle();
    assert.equal((await snapshot()).panels[0].overflowY, 'visible');
    assert(await evaluate("!!document.querySelector('.shared-color-picker-panel')"));
    await click('.shared-color-picker-panel [data-color-value="accent"]');
    await settle();
    assert.equal((await snapshot()).colorSelections, 1);
    assert.equal((await snapshot()).panels.length, 1);

    // 子菜单父项的箭头必须与主菜单同尺寸；箭头失控会把模型名挤没（Provider → 模型 → 思考强度）。
    await mount({
      manual,
      variant: 'minimal',
      optionLabelOverflow: 'marquee-on-hover',
    });
    await hover('.custom-select__options .select-option:nth-of-type(5)');
    await settle();
    const [plainRow, parentRow] = await evaluate('window.menuFixture.submenuRows()');
    if (process.env.LINNYA_MENU_BROWSER_SUBMENU_SCREENSHOT) {
      await writeFile(
        process.env.LINNYA_MENU_BROWSER_SUBMENU_SCREENSHOT,
        (await window.webContents.capturePage()).toPNG()
      );
    }
    assert.equal(parentRow.text, 'Reasoning model');
    assert.equal(parentRow.arrowWidth, 12, JSON.stringify(parentRow));
    assert.equal(parentRow.arrowHeight, 12, JSON.stringify(parentRow));
    assert.equal(parentRow.rowHeight, plainRow.rowHeight, JSON.stringify(parentRow));
    assert(parentRow.labelWidth >= parentRow.labelTextWidth - 1, JSON.stringify(parentRow));
  }
  await evaluate('window.menuFixture.mountCompactMenu()');
  const compact = await evaluate('window.menuFixture.compactMenuGeometry()');
  {
    const detail = JSON.stringify(compact);
    // 紧凑菜单按内容定宽，但不超过普通子菜单的 320px 上限与可用视口。
    assert(compact.panel.width > 180, detail);
    assert(compact.panel.width <= 320, detail);
    assert(compact.panel.left >= 0 && compact.panel.right <= compact.viewport.width, detail);
    // 不出现横向滚动条；长文案省略，快捷键始终完整留在行内。
    assert(compact.panel.scrollWidth <= compact.panel.clientWidth, detail);
    assert(compact.rows.length === 3, detail);
    for (const row of compact.rows) {
      assert(row.shortcutScrollWidth <= row.shortcutClientWidth, detail);
      assert(row.shortcutLeft >= row.labelRight - 0.5, detail);
      assert(row.shortcutRight <= row.rowRight + 0.5, detail);
    }
    const longRow = compact.rows[2];
    assert(longRow.labelScrollWidth > longRow.labelClientWidth, detail);
  }

  for (const theme of ['light', 'dark', 'moon-blue']) {
    await evaluate(`window.menuFixture.mountTrigger(${JSON.stringify(theme)})`);
    const trigger = await evaluate('window.menuFixture.triggerGeometry()');
    // 触发器按内容收缩时，文字与箭头笔画之间要留出间隙，箭头仍落在触发器内。
    assert(trigger.chevronLeft - trigger.textRight >= 8, JSON.stringify(trigger));
    assert(trigger.chevronRight <= trigger.triggerRight, JSON.stringify(trigger));
  }
  for (const theme of ['light', 'dark', 'moon-blue']) {
    await evaluate(`window.menuFixture.mountCheckmarkSelect(${JSON.stringify(theme)})`);
    const check = await evaluate('window.menuFixture.checkmarkGeometry()');
    if (process.env.LINNYA_MENU_BROWSER_CHECKMARK_SCREENSHOT) {
      await writeFile(
        `${process.env.LINNYA_MENU_BROWSER_CHECKMARK_SCREENSHOT}-${theme}.png`,
        (await window.webContents.capturePage({ x: 20, y: 20, width: 220, height: 140 })).toPNG()
      );
    }
    const [selected, idle] = check.rows;
    const detail = JSON.stringify(check);
    // 菜单与触发器同宽，且完整放下文字、间距和对勾槽位，没有横向滚动。
    assert.equal(check.panelWidth, check.triggerWidth, detail);
    assert(check.panelScrollWidth <= check.panelClientWidth, detail);
    assert.equal(selected.text, '简体中文', detail);
    assert.equal(idle.text, 'English', detail);
    assert(selected.selected && !idle.selected, detail);
    for (const row of check.rows) {
      // 对勾槽位定宽 16px、紧贴选项右侧内边距，文字与槽位之间留出间距且不重叠。
      assert.equal(row.slotWidth, 16, detail);
      assert(Math.abs(row.rowRight - row.rowPaddingRight - row.slotRight) <= 0.5, detail);
      assert(row.slotLeft - row.textRight >= 8, detail);
      assert(row.textLeft >= row.rowLeft, detail);
    }
    // 只有选中项画出对勾（16px，颜色随选中文字），未选中项的槽位空着但位置相同。
    assert.equal(selected.iconWidth, 16, detail);
    assert.equal(selected.iconHeight, 16, detail);
    assert.equal(selected.iconColor, selected.labelColor, detail);
    assert.equal(idle.iconWidth, null, detail);
    assert.equal(selected.slotLeft, idle.slotLeft, detail);
    assert.equal(selected.slotRight, idle.slotRight, detail);
    assert.notEqual(selected.rowBackground, idle.rowBackground, detail);
  }
  // 锚定定位（useAnchoredPosition）的真实几何。
  const anchored = async options => {
    await evaluate(`window.menuFixture.mountAnchored(${JSON.stringify(options)})`);
    return evaluate('window.menuFixture.anchoredGeometry()');
  };
  let geometry = await anchored({ x: 100, y: 100 });
  assert.equal(geometry.floating.side, 'bottom', JSON.stringify(geometry));
  assert.equal(geometry.floating.top, geometry.anchor.bottom + 8, JSON.stringify(geometry));
  assert.equal(geometry.floating.left, geometry.anchor.left, JSON.stringify(geometry));
  geometry = await anchored({ x: 300, y: 100, gap: 4, align: 'end' });
  assert.equal(geometry.floating.top, geometry.anchor.bottom + 4, JSON.stringify(geometry));
  assert.equal(geometry.floating.right, geometry.anchor.right, JSON.stringify(geometry));
  geometry = await anchored({ x: 300, y: 100, alignOffset: -8 });
  assert.equal(geometry.floating.left, geometry.anchor.left - 8, JSON.stringify(geometry));
  geometry = await anchored({ x: 300, y: 100, align: 'end', alignOffset: -8 });
  assert.equal(geometry.floating.right, geometry.anchor.right + 8, JSON.stringify(geometry));
  // 下方放不下翻到上方；浮层仍在入场缩放中，也必须按布局尺寸留出 8px，不贴住锚点。
  geometry = await anchored({ x: 100, y: 540, scaled: true });
  assert.equal(geometry.floating.side, 'top', JSON.stringify(geometry));
  assert.equal(geometry.floating.bottom, geometry.anchor.top - 8, JSON.stringify(geometry));
  geometry = await anchored({ x: 100, y: 540, flip: false });
  assert.equal(geometry.floating.side, 'bottom', JSON.stringify(geometry));
  // 上下都放不下：推回视口，不出屏。
  geometry = await anchored({ x: 100, y: 260, panelHeight: 400 });
  assert(geometry.floating.top >= 8 && geometry.floating.bottom <= geometry.viewport.height - 8, JSON.stringify(geometry));
  geometry = await anchored({ x: 860, y: 100 });
  assert.equal(geometry.floating.right, geometry.viewport.width - 8, JSON.stringify(geometry));
  geometry = await anchored({ x: 100, y: 100, inScroller: true });
  const topBeforeScroll = geometry.floating.top;
  await evaluate('window.menuFixture.scrollAnchored(50)');
  geometry = await evaluate('window.menuFixture.anchoredGeometry()');
  assert.equal(topBeforeScroll - geometry.floating.top, 50, JSON.stringify(geometry));
  assert.equal(geometry.floating.top, geometry.anchor.bottom + 8, JSON.stringify(geometry));
  geometry = await anchored({ x: 400, y: 300, point: true, gap: 0 });
  assert.equal(geometry.floating.top, 300, JSON.stringify(geometry));
  assert.equal(geometry.floating.left, 400, JSON.stringify(geometry));
  geometry = await anchored({ x: 100, y: 100, matchAnchorWidth: true });
  assert.equal(geometry.floating.width, geometry.anchor.width, JSON.stringify(geometry));
  geometry = await anchored({ x: 100, y: 100, panelHeight: 2000, fitViewportHeight: true });
  assert.equal(geometry.floating.bottom, geometry.viewport.height - 8, JSON.stringify(geometry));
  window.setContentSize(260, 240);
  await mount({ manual: true, x: 20, y: 20 });
  await focus('.custom-select__options .select-option');
  await press('RIGHT');
  withinViewport(await snapshot());
  await press('END');
  assert((await snapshot()).panels[0].activeVisible);
  window.setContentSize(900, 600);
  await window.webContents.debugger.attach('1.3');
  await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
  });
  await mount({ manual: true, x: 690, y: 380 });
  await focus('.custom-select__options .select-option');
  await press('RIGHT');
  withinViewport(await snapshot());
  assert(await evaluate("matchMedia('(prefers-reduced-motion: reduce)').matches"));
  if (process.env.LINNYA_MENU_BROWSER_SCREENSHOT) {
    await writeFile(
      process.env.LINNYA_MENU_BROWSER_SCREENSHOT,
      (await window.webContents.capturePage()).toPNG()
    );
  }
  window.destroy();
  console.log(
    'Menu Chromium checks passed: 170/171 rows, 3 themes, manual/Teleport, native keys/wheel, 2 levels, resize, custom content, trigger arrow gap, selected checkmark, anchored position (gap, align offset, flip, shift, scale, scroll, point, width, height).'
  );
}
run().then(
  () => app.exit(0),
  error => {
    console.error(error?.stack ?? error?.message ?? JSON.stringify(error));
    app.exit(1);
  }
);
