import {
  CSV_CREATE_TYPES,
  type BaseCsvMapping,
  type BaseCsvPreview,
  type BaseCsvCreateType,
} from '../../../shared/definitions/csv';

export function csvColumnRows(
  initial: BaseCsvPreview,
  choices: Readonly<Record<string, string>>,
  label: (key: string) => string,
  typeLabel: (key: string) => string
) {
  return initial.columns.map(col => ({
    name: col.name,
    choice: choices[col.name] ?? (col.action === 'match' ? `field:${col.fieldId}` : 'skip'),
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
export function csvMapping(choices: Readonly<Record<string, string>>): BaseCsvMapping {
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
  return { fields: Object.fromEntries(fields), createTypes: Object.fromEntries(createTypes) };
}
