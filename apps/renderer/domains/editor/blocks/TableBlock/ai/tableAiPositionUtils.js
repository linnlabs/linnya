/**
 * tableAiPositionUtils.js
 * 
 * 此文件包含与表格AI功能交互相关的数据提取工具函数。
 * 主要用于从表格选区中提取列引用信息。
 * 
 * 依赖：
 * - @tiptap/pm/tables 中的 CellSelection
 * - 表格位置和内容工具函数
 */

import { CellSelection } from '@tiptap/pm/tables';
import { getTableSelectionContent } from '../utils/tableContentUtils';
import { cellPositionToCoordinate as tableToExcelCoordinate } from '../position/tableCoordinateUtils';
import { selectedRect } from '@tiptap/pm/tables';
import { getTableMap } from '../position/tableMapUtils';

/**
 * 从表格选区提取列引用信息
 *
 * @param {import('@tiptap/pm/state').EditorState} state - 编辑器状态
 * @param {CellSelection} selection - 表格选区
 * @returns {{
 *   columnRefs: Array<{name: string, reference: string, range: string}>,
 *   selectionRange: string,
 *   rawRect: Rect,
 *   rowCount: number,
 *   columnCount: number
 * } | null} 列引用信息或null（如果提取失败）
 */
export function extractColumnReferences(state, selection) {
  if (!state || !(selection instanceof CellSelection)) {
    return null;
  }
  
  try {
    const rect = selectedRect(state);
    if (!rect) return null;
    
    const tableNode = selection.$anchorCell.node(-1);
    if (!tableNode) return null;
    
    const map = getTableMap(tableNode);
    if (!map) return null;
    
    const startRow = rect.top;
    const endRow = rect.bottom - 1;
    const startCol = rect.left;
    const endCol = rect.right - 1;
    
    const columnRefs = [];
    for (let col = startCol; col <= endCol; col++) {
      const startCoord = tableToExcelCoordinate(startRow, col);
      const endCoord = tableToExcelCoordinate(endRow, col);
      const range = `${startCoord}:${endCoord}`;
      const name = range;
      const reference = range;
      const currentColumnRect = {
        top: startRow,
        bottom: endRow + 1,
        left: col,
        right: col + 1
      };
      columnRefs.push({
        name,
        reference,
        range,
        rect: currentColumnRect
      });
    }
    
    const selectionStart = tableToExcelCoordinate(startRow, startCol);
    const selectionEnd = tableToExcelCoordinate(endRow, endCol);
    const selectionRangeString = `${selectionStart}:${selectionEnd}`;
    
    return {
      columnRefs,
      selectionRange: selectionRangeString,
      rawRect: rect,
      rowCount: endRow - startRow + 1,
      columnCount: endCol - startCol + 1
    };
  } catch (e) {
    console.error('[tableAiPositionUtils] 提取列引用信息时出错:', e);
    return null;
  }
}

/**
 * 获取表格列标题（表头）
 * 
 * @param {import('@tiptap/pm/model').Node} tableNode - 表格节点
 * @returns {string[]} 列标题数组
 */
export function getTableColumnHeaders(tableNode) {
  if (!tableNode || !tableNode.firstChild) return [];
  
  const headers = [];
  const firstRow = tableNode.firstChild;
  
  // 遍历第一行的单元格，提取内容作为表头
  firstRow.forEach((cell, _, i) => {
    let header = '';
    
    // 获取单元格内容（假设有tableCellContentBlock）
    const contentBlock = cell.firstChild;
    if (contentBlock) {
      // 收集文本内容
      contentBlock.descendants(node => {
        if (node.isText) {
          header += node.text || '';
        }
        return true;
      });
    }
    
    headers.push(header || `列${i + 1}`);
  });
  
  return headers;
} 