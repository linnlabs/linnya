import {
  WORKBENCH_CELL_OUTPUT_LIMIT, type WorkbenchActivityCell, type WorkbenchActivityRow,
  type WorkbenchActivityTotalsQuery,
} from '@app/schemas/workbench';
import type { RunOutputEntry } from 'src/domains/action-ledger';
import type { ActivitySegment } from '../definitions/workbenchPorts';
import { activityOutputReader } from './activityConversations';

const CONVERSATION_LIMIT = 100;

/** 每次定位本地钟面上的下一个整点，跨夏令时的午夜和三点仍然对齐。 */
function activityEdges({ from, to, bucket }: WorkbenchActivityTotalsQuery): number[] {
  const edges = [from];
  const cursor = new Date(from);
  while (cursor.getTime() < to) {
    if (bucket === 'three_hours') cursor.setHours((Math.floor(cursor.getHours() / 3) + 1) * 3, 0, 0, 0);
    else {
      const days = bucket === 'week' ? 7 - (cursor.getDay() + 6) % 7 : 1;
      cursor.setDate(cursor.getDate() + days);
      cursor.setHours(0, 0, 0, 0);
    }
    if (cursor.getTime() < to) edges.push(cursor.getTime());
  }
  edges.push(to);
  return edges;
}

interface Cell {
  work: number;
  conversations: Set<string>;
  documents: Map<string, RunOutputEntry>;
}
interface Row {
  id: string;
  title: string | null;
  running: boolean;
  last: number;
  conversations: Set<string>;
  documents: Set<string>;
  cells: Map<number, Cell>;
}

function projectCell(index: number, cell: Cell): WorkbenchActivityCell {
  return {
    index, work_ms: cell.work, conversation_count: cell.conversations.size, output_count: cell.documents.size,
    outputs: [...cell.documents.values()].sort((a, b) => b.at - a.at).slice(0, WORKBENCH_CELL_OUTPUT_LIMIT)
      .map(entry => ({ title: entry.title, document_type: entry.documentType })),
  };
}

function projectRow(row: Row): WorkbenchActivityRow {
  const cells = [...row.cells].sort(([a], [b]) => a - b).map(([index, cell]) => projectCell(index, cell));
  return {
    id: row.id, title: row.title, running: row.running, last_worked_at: row.last,
    work_ms: cells.reduce((total, cell) => total + cell.work_ms, 0), conversation_count: row.conversations.size,
    output_count: row.documents.size, cells,
  };
}

export function activityTotals(
  query: WorkbenchActivityTotalsQuery, segments: readonly ActivitySegment[], entries: readonly RunOutputEntry[], now: number,
) {
  const edges = activityEdges(query);
  const grouped = new Map<string, Row>();
  const takeEntries = activityOutputReader(entries, now);
  const expanded = query.project_id !== undefined;
  for (const segment of segments) {
    const { conversationId, projectId, projectName, title } = segment.identity;
    const id = expanded ? conversationId : projectId;
    let row = grouped.get(id);
    if (!row) {
      row = {
        id, title: expanded ? title.trim() || null : projectName, running: false, last: 0,
        conversations: new Set(), documents: new Set(), cells: new Map(),
      };
      grouped.set(id, row);
    }
    row.conversations.add(conversationId);
    row.running ||= segment.endedAt === null;
    const end = Math.min(segment.endedAt ?? now, query.to);
    row.last = Math.max(row.last, end);
    const outputs = takeEntries(segment);
    // 同清单，段含终点。恰在格线上的零时长段和产出也有归属。
    let index = edges.findIndex(edge => edge > Math.max(query.from, segment.startedAt)) - 1;
    for (; index < edges.length - 1 && edges[index] <= end; index++) {
      const from = edges[index];
      const to = edges[index + 1];
      let cell = row.cells.get(index);
      if (!cell) {
        cell = { work: 0, conversations: new Set(), documents: new Map() };
        row.cells.set(index, cell);
      }
      cell.work += Math.min(end, to) - Math.max(segment.startedAt, from);
      cell.conversations.add(conversationId);
      for (const entry of outputs) {
        if (entry.at < from || entry.at >= to) continue;
        row.documents.add(entry.documentId);
        const previous = cell.documents.get(entry.documentId);
        if (!previous || previous.at < entry.at) cell.documents.set(entry.documentId, entry);
      }
    }
  }
  const rows = [...grouped.values()].map(projectRow).sort((a, b) => {
    if (!expanded) {
      const recent = b.cells[b.cells.length - 1].index - a.cells[a.cells.length - 1].index;
      if (recent) return recent;
    }
    return b.work_ms - a.work_ms || b.last_worked_at - a.last_worked_at || a.id.localeCompare(b.id);
  });
  return { edges, row_count: rows.length, rows: expanded ? rows.slice(0, CONVERSATION_LIMIT) : rows };
}
