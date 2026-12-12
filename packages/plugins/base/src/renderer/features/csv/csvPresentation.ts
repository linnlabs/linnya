import {
  CSV_CREATE_TYPES,
  type BaseCsvMapping,
  type BaseCsvPreview,
  type BaseCsvCreateType,
  type BaseCsvPercentReading,
} from '../../../shared/definitions/csv';

/** 用户没改过的列沿用预检的匹配：同名列导入，未知列跳过。 */
function currentChoice(
  initial: BaseCsvPreview,
  choices: Readonly<Record<string, string>>,
  name: string
): string {
  const col = initial.columns.find(c => c.name === name);
  return choices[name] ?? (col?.action === 'match' ? `field:${col.fieldId}` : 'skip');
}

export function csvColumnRows(
  initial: BaseCsvPreview,
  choices: Readonly<Record<string, string>>,
  label: (key: string) => string,
  typeLabel: (key: string) => string
) {
  return initial.columns.map(col => ({
    name: col.name,
    choice: currentChoice(initial, choices, col.name),
    options: [
      { value: 'skip', text: label('skip') },
      ...initial.targets.map(t => ({
        value: `field:${t.fieldId}`,
        text: `${t.label} · ${typeLabel(t.type)}`,
      })),
      ...(!col.fieldId
        ? CSV_CREATE_TYPES.map(t => ({
            value: `create:${t}`,
            text: `${label('create')} · ${typeLabel(t)}`,
          }))
        : []),
    ],
  }));
}
/**
 * 读法只交给当前映射到百分比列的 CSV 列：改映到别的列后，之前选的读法留在界面状态里，
 * 不随请求发出（后端会拒绝指到非百分比列的读法），改回百分比列时恢复。
 */
function percentPlainFor(
  initial: BaseCsvPreview,
  choices: Readonly<Record<string, string>>,
  readings: Readonly<Record<string, BaseCsvPercentReading>>
): BaseCsvMapping['percentPlain'] {
  const percentTargets = new Set(
    initial.targets.filter(t => t.type === 'percent').map(t => `field:${t.fieldId}`)
  );
  const entries = Object.entries(readings).filter(([name]) =>
    percentTargets.has(currentChoice(initial, choices, name))
  );
  return entries.length ? Object.fromEntries(entries) : undefined;
}

export function csvMapping(
  choices: Readonly<Record<string, string>>,
  readings: Readonly<Record<string, BaseCsvPercentReading>> = {},
  initial?: BaseCsvPreview
): BaseCsvMapping {
  const fields: [string, string | null][] = [],
    createTypes: [string, BaseCsvCreateType][] = [];
  for (const [name, choice] of Object.entries(choices)) {
    if (choice === 'skip') fields.push([name, null]);
    else if (choice.startsWith('field:')) fields.push([name, choice.slice(6)]);
    else {
      const type = CSV_CREATE_TYPES.find(t => choice === `create:${t}`);
      if (type) createTypes.push([name, type]);
    }
  }
  const percentPlain = initial && percentPlainFor(initial, choices, readings);
  return {
    fields: Object.fromEntries(fields),
    createTypes: Object.fromEntries(createTypes),
    ...(percentPlain && { percentPlain }),
  };
}
