import { UPDATE_ROOT_NOTICE } from '../definitions/sourceDependencyBom';

// 只在全文不匹配时定位差异。一个包可能有多个版本，一份许可证正文也可能由多个包共用。
function packageEvidence(notice: string): Map<string, string> {
  const evidence = new Map<string, string>();
  const [inventory, ...sections] = notice.split(/^----- (?=\S.* -----$)/mu);
  for (const match of inventory.matchAll(/^- (\S+@\S+) — .+$/gmu)) {
    const identity = match[1];
    evidence.set(identity, `${evidence.get(identity) ?? ''}${match[0]}\n`);
  }
  for (const section of sections) {
    const [header, appliesTo, ...body] = section.split('\n');
    if (!appliesTo?.startsWith('Applies to: ')) continue;
    const document = `${header}\n${body.join('\n')}`;
    for (const identity of appliesTo.slice('Applies to: '.length).split(', ')) {
      // 归属变化只归到增减的包，不把共用同一正文的其他包都报成变更。
      const entry = evidence.get(identity);
      if (entry !== undefined) evidence.set(identity, entry + document);
    }
  }
  return evidence;
}

export function compareSourceNotices(current: string, generated: string): string | undefined {
  if (current === generated) return undefined;

  const actual = packageEvidence(current);
  const expected = packageEvidence(generated);
  const missing = [...expected.keys()].filter(id => !actual.has(id));
  const obsolete = [...actual.keys()].filter(id => !expected.has(id));
  const changed = [...expected.keys()].filter(
    id => actual.has(id) && actual.get(id) !== expected.get(id)
  );
  const lines = current.split('\n');
  const generatedLines = generated.split('\n');
  const index = generatedLines.findIndex((line, i) => lines[i] !== line);
  const lineNumber = (index < 0 ? generatedLines.length : index) + 1;
  const details = [`NOTICE 与生成结果不一致，首处差异在第 ${lineNumber} 行。`];
  if (missing.length) details.push(`缺少 ${missing.join(', ')}。`);
  if (obsolete.length) details.push(`多出 ${obsolete.join(', ')}。`);
  if (changed.length) details.push(`包信息或许可正文有变更 ${changed.join(', ')}。`);
  return [...details, UPDATE_ROOT_NOTICE].join(' ');
}
