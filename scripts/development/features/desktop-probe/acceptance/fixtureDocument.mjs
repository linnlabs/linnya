import assert from 'node:assert/strict';

/** 从项目概览点开夹具里的《行业报告》，与用户打开文档走同一条路。fixture 是 `fixture project-overview` 的返回值。 */
export async function openFixtureReport(run, fixture) {
  await run('open', fixture.projectId, '--overview');
  await run('wait', '--expr', `document.querySelectorAll('.project-overview__row').length === ${fixture.documents}`);
  const row = await run('eval', `[...document.querySelectorAll('.project-overview__row')].findIndex(row => row.innerText.includes('行业报告'))`);
  assert.ok(row.value >= 0, '概览里没有夹具文档');
  await run('click', '--selector', `.project-overview__row:nth-child(${row.value + 1}) .project-overview__name`);
}
