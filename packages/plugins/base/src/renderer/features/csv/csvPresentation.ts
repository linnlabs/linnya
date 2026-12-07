import type { LocalizedText } from '@app/localization';
import type { BaseCsvPreview } from '../../../shared/definitions/csv';

type CsvColumn = BaseCsvPreview['columns'][number];
export type CsvColumnChoice = 'match' | 'create' | 'skip';

export function isCsvColumnChoice(value: unknown): value is CsvColumnChoice {
  return value === 'match' || value === 'create' || value === 'skip';
}

export interface CsvColumnRow {
  readonly name: string;
  readonly choice: CsvColumnChoice;
  /** 后端已经定好去向的列（匹配到已有列，或图片、生成列只能跳过），只展示不让改。 */
  readonly locked: boolean;
  readonly options: readonly { value: CsvColumnChoice; text: string }[];
}

export interface CsvColumnText {
  readonly match: string;
  readonly create: string;
  readonly skip: string;
  readonly type: (type: CsvColumn['type']) => string;
}

/**
 * 把预检给的每一列投影成“左边列名、右边去向”的一行。导入请求只认 createColumns：
 * 匹配列总会写入、标为跳过的列总不写入，只有未知列能在“新建文本列 / 跳过”之间选，默认跳过。
 */
export function csvColumnRows(
  preview: BaseCsvPreview,
  create: readonly string[],
  text: CsvColumnText
): CsvColumnRow[] {
  return preview.columns.map(column => {
    const typed = (base: string) => `${base} · ${text.type(column.type)}`;
    if (column.action === 'match')
      return {
        name: column.name,
        choice: 'match',
        locked: true,
        options: [{ value: 'match', text: typed(text.match) }],
      };
    if (column.action === 'skip')
      return {
        name: column.name,
        choice: 'skip',
        locked: true,
        options: [{ value: 'skip', text: typed(text.skip) }],
      };
    return {
      name: column.name,
      choice: create.includes(column.name) ? 'create' : 'skip',
      locked: false,
      options: [
        { value: 'create', text: text.create },
        { value: 'skip', text: text.skip },
      ],
    };
  });
}

export function applyColumnChoice(create: readonly string[], name: string, choice: CsvColumnChoice) {
  const rest = create.filter(item => item !== name);
  return choice === 'create' ? [...rest, name] : rest;
}

/** 预检后能否导入：有无法解析的格子时先让用户修文件，不导一半。 */
export function canRunTransfer(
  mode: 'import' | 'export',
  busy: boolean,
  preview: BaseCsvPreview | undefined
) {
  if (busy) return false;
  return mode === 'export' || (!!preview && preview.invalidCells === 0);
}

/**
 * 共用文案表里还没有的句子。先带中文默认值直接交给 t()：键登记进插件文案表后自动改用目录里的译文，
 * 这里的默认值只在登记前兜底。登记后删掉这份清单，改回 baseText。
 */
export const pendingCsvText = {
  file: { key: 'base.csv.file', fallback: '文件' },
  chooseFile: { key: 'base.csv.chooseFile', fallback: '选择文件' },
  columns: { key: 'base.csv.columns', fallback: '列' },
  dismiss: { key: 'base.csv.dismiss', fallback: '取消' },
} as const satisfies Record<string, LocalizedText>;
