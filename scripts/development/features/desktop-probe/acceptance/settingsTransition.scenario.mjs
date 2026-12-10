import assert from 'node:assert/strict';

export async function settingsTransitionScenario({ run }, evidence) {
  const overlay = '.settings-modal-overlay';
  await evidence.check('设置弹窗入场和离场均保留中间画面，定格后页面恢复', async () => {
    const frames = (...args) => run('record', 'frames', '--target', overlay, '--at', '0,20,40,80,120,160,200', '--', ...args);
    const enter = await frames('click', '--selector', '.settings-button');
    assert.notEqual(enter.frames[1].sha256, enter.frames.at(-1).sha256);
    await run('wait', '--settle');
    const leave = await frames('press', 'Escape');
    assert.equal(new Set(leave.frames.slice(0, 3).map(frame => frame.sha256)).size, 3);
    await run('wait', '--selector', overlay, '--state', 'detached');
  });
}
