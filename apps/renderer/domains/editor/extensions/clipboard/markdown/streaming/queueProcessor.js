// src/renderer/shared/extensions/markdown/streaming/queueProcessor.js
// 流式处理器 - 基于 WASM BlockEvent

import { Fragment } from '@tiptap/pm/model';
import { STREAMING_PLUGIN_KEY } from '../definitions/streamingPluginKey';
import { generateBlockId } from '../../../../../../shared/utils/idUtils';
import { NodeFinder } from '../../../position/NodeFinder';
import { isMarkdownChartSpecInvalidError, admitMarkdownImageEvent, MarkdownImageInvalidError } from '@app/schemas';
import { useNotificationStore } from '@/app/notification';
import { admitChartBlockEvent, buildInlineNodesFromStructuredContent, isChartBlockEvent } from '../../../../services/markdownRuntime';
import { listChartIssues } from '../../../../features/chart-editing';
import { resolveCurrentEditorMessage } from '../../../../functions/resolveCurrentEditorMessage';
import { captureStreamingFollowSelection, isStreamingFollowSelectionCurrent } from '../functions/streamingFollowSelection';

// 在文件顶部或合适的位置定义一个常量作为元数据键
const IS_STREAMING_CONTENT_TRANSACTION = 'isStreamingContentTransaction';

/**
 * 流式处理函数 - 基于 WASM BlockEvent
 * @param {object} editor - Tiptap 编辑器实例
 * @param {object} pluginState - 当前 StreamingMarkdown 插件的状态
 * @param {ReadonlyArray<unknown>} inputData - BlockEvent 数组 (来自WASM StreamingParser；逐项校验后才使用，所以不预设元素形状)
 * @param {object} options - 选项 { finalize: boolean, errorOccurred?: boolean }
 */
export function processQueue(editor, pluginState, inputData, options = {}) {
    const { finalize = false, errorOccurred = false } = options;

    if (!editor || !editor.view || editor.isDestroyed) {
        // console.warn('[处理器 WSM] 编辑器无效');
        return;
    }
    
    // 从插件状态获取所需信息
    const { currentInsertPos, initialBlockContext, hasProcessedFirstEventYet } = pluginState;
    let newCurrentInsertPos = currentInsertPos; // 用于在循环中更新
    let newHasProcessedFirstEventYet = hasProcessedFirstEventYet;
    const initialFollowSelection = pluginState.followSelection ?? null;
    let followSelection = initialFollowSelection;

    try {
        const eventsToProcess = Array.isArray(inputData) ? inputData : [];
        // 旧流式入口没有 Host 资产接管；整批先检查，不能创建只有默认属性的空图片。
        for (const event of eventsToProcess) {
            if (event && typeof event.block_type === 'string' && admitMarkdownImageEvent(event)) {
                throw new MarkdownImageInvalidError('流式输入不能接管图片来源，请使用文档文件写入或图片粘贴入口。');
            }
        }
        for (const blockEvent of eventsToProcess) {
            if (blockEvent && typeof blockEvent.block_type === 'string') {
                if (blockEvent.block_type === 'BaseBlock') {
                    const isEmptyStructuredContent = !blockEvent.structured_content || blockEvent.structured_content.every(f => f.type === 'text' && (f.text == null || f.text.trim() === ''));
                    const isEmptyRawContent = !blockEvent.raw_content_fallback || blockEvent.raw_content_fallback.trim() === '';
                    if (isEmptyStructuredContent && isEmptyRawContent) {
                        continue; 
                    }
                }

                const isFirstEventInStream = !newHasProcessedFirstEventYet;
                const shouldFollow = isStreamingFollowSelectionCurrent(editor.state.selection, followSelection);
                if (!shouldFollow) followSelection = null;

                // 调用 insertBlockEvent，传递所需状态
                const insertionResult = insertBlockEvent(
                    editor, 
                    blockEvent, 
                    isFirstEventInStream, 
                    initialBlockContext, 
                    newCurrentInsertPos,
                    shouldFollow
                );

                if (insertionResult) {
                    newCurrentInsertPos = insertionResult.newInsertPos;
                    newHasProcessedFirstEventYet = true; // 标记第一个事件已处理
                    if (shouldFollow) {
                        followSelection = captureStreamingFollowSelection(editor.state.selection);
                    }
                } else {
                    // 插入失败，保持当前 newCurrentInsertPos，避免后续插入位置错误
                }
            }
        }
        
        if (finalize) {
            // 流结束时重置插件状态；只有仍与开始位置一致的光标才允许收尾定位。
            const stillFollowing = isStreamingFollowSelectionCurrent(editor.state.selection, followSelection);
            let finalErrorState = pluginState.streamingError;
            if (!finalErrorState && errorOccurred) {
                finalErrorState = {
                    message: resolveCurrentEditorMessage('editor.aiWriting.error.streamEndedAbnormally'),
                    code: "stream_error"
                };
            }
            
            editor.commands.setStreamingState?.({
                isActiveStream: false,
                streamingError: finalErrorState,
                currentInsertPos: null,      // 清理
                initialBlockContext: null, // 清理
                hasProcessedFirstEventYet: false, // 重置为下一次流准备
                followSelection: null
            });
            return newHasProcessedFirstEventYet && stillFollowing ? newCurrentInsertPos : null;
        }
        if (newHasProcessedFirstEventYet !== hasProcessedFirstEventYet || newCurrentInsertPos !== currentInsertPos || followSelection !== initialFollowSelection) {
            editor.commands.setStreamingState({
                currentInsertPos: newCurrentInsertPos,
                initialBlockContext: null,
                hasProcessedFirstEventYet: newHasProcessedFirstEventYet,
                followSelection,
            });
        }
    } catch (error) {
        console.error('[StreamingMarkdown] 队列处理失败:', error);
        if (error instanceof MarkdownImageInvalidError) useNotificationStore().show(error.message, 'error');
        editor.commands.setStreamingState?.({
            isActiveStream: false,
            streamingError: {
                message: error instanceof MarkdownImageInvalidError ? error.message : resolveCurrentEditorMessage('editor.aiWriting.error.queueProcessingFailed'),
                code: error instanceof MarkdownImageInvalidError ? error.code : "queue_processing_error"
            },
            currentInsertPos: null,
            initialBlockContext: null,
            hasProcessedFirstEventYet: false,
            followSelection: null
        });
    }
}


/**
 * 根据 BlockEvent 在编辑器中插入内容。
 * @param {object} editor - Tiptap 编辑器实例
 * @param {object} blockEvent - 从 WASM StreamingParser 获取的 BlockEvent 对象
 * @param {boolean} isFirstEventInStream - 是否是当前流的第一个事件
 * @param {object | null} initialBlockCtx - 初始触发点上下文 (来自插件状态)
 * @param {number | null} currentTargetInsertPos - 当前建议的插入位置 (来自插件状态)
 * @param {boolean} followCursor - 是否仍跟随用户写作开始时的选区
 * @returns {{ newInsertPos: number } | null} 返回新的插入位置，如果插入失败则返回null
 */
function insertBlockEvent(editor, blockEvent, isFirstEventInStream, initialBlockCtx, currentTargetInsertPos, followCursor) {
    if (!blockEvent || typeof blockEvent.block_type !== 'string' || !editor.schema) {
        // console.warn('[处理器 WSM] insertBlockEvent 收到无效的 blockEvent 或 schema 无效:', blockEvent);
        return null;
    }

    if (isFirstEventInStream && initialBlockCtx && blockEvent.block_type === 'BaseBlock') {
        // 等待首段时用户可能已经输入正文，或将下一段合并到这里。只允许向仍为空的原段落插入。
        const pos = initialBlockCtx.emptyBaseBlockNodePos;
        const block = editor.state.doc.nodeAt(pos);
        if (block?.type.name === 'baseBlock' && !block.content.size) {
            const content = buildContentFromBlockEvent(blockEvent, editor.schema);
            if (!content.length) return null;
            const success = editor.chain()
                .setMeta(IS_STREAMING_CONTENT_TRANSACTION, true)
                .insertContentAt(pos + 1, Fragment.fromArray(content).toJSON(), { updateSelection: followCursor })
                .run();
            if (!success) return null;
            // 原地写入使根块变长，后续段落须跟随映射后的块尾。
            return { newInsertPos: STREAMING_PLUGIN_KEY.getState(editor.state).initialBlockContext.initialRootBlockEndPos };
        }
    }
    return insertNewRootBlock(editor, blockEvent, currentTargetInsertPos, followCursor);
}

/**
 * 流式写入的图表围栏与导入共用准入：合法才落地为图表块；无效整体跳过并提示，
 * 不提交半个规格，已经落地的块与后续内容不受影响。
 * @returns 准入后的规格；无效时返回 null
 */
function admitStreamingChart(blockEvent) {
    try {
        return admitChartBlockEvent(blockEvent);
    } catch (error) {
        if (!isMarkdownChartSpecInvalidError(error)) throw error;
        useNotificationStore().show(
            resolveCurrentEditorMessage('editor.chart.streaming.invalid', { detail: listChartIssues(error, resolveCurrentEditorMessage)[0] ?? '' }),
            'warning',
        );
        return null;
    }
}

/**
 * 辅助函数：创建并插入一个新的 RootBlock
 */
function insertNewRootBlock(editor, blockEvent, targetInsertPos, followCursor) {
    const {
        block_type: contentType,
        raw_content_fallback,
        language,
        level: blockLevel,
    } = blockEvent;

    const schema = editor.schema;
    const generatedContentNodeId = generateBlockId(); // Generate ID for the content node

    const blockAttrs = { id: generatedContentNodeId }; // Pass this ID to createRootBlock
    let chartSpec = null;
    if (isChartBlockEvent(blockEvent)) {
        chartSpec = admitStreamingChart(blockEvent);
        if (!chartSpec) return null;
        blockAttrs.blockType = 'chart';
        blockAttrs.spec = chartSpec;
    } else if (contentType === 'HtmlBlock') {
        blockAttrs.source = raw_content_fallback;
        blockAttrs.blockType = 'html';
    } else if (contentType === 'LatexBlock') {
        blockAttrs.latexSource = raw_content_fallback || '';
        blockAttrs.blockType = 'latex'; 
    } else if (contentType === 'HeadingBlock') {
        blockAttrs.level = blockLevel || 1;
    } else if (contentType === 'CodeBlock') {
        blockAttrs.language = language || '';
    } else if (contentType === 'ListItemBlock') {
        blockAttrs.listType = blockEvent.list_type || 'bullet';
        blockAttrs.level = blockEvent.list_level || 0;
        blockAttrs.start = typeof blockEvent.attrs?.start === 'number' ? blockEvent.attrs.start : null;
        blockAttrs.marker = typeof blockEvent.attrs?.marker === 'string' ? blockEvent.attrs.marker : null;
        blockAttrs.separatorBefore = blockEvent.attrs?.separatorBefore === 'tight' || blockEvent.attrs?.separatorBefore === 'loose' ? blockEvent.attrs.separatorBefore : null;
    }

    // 特殊处理：TableBlock 需要根据 attrs 中的 TableModel 构建表格节点树
    let effectiveContentType = chartSpec ? 'chartBlock' : contentType === 'HtmlBlock' ? 'htmlBlock' : contentType;
    let tableChildren = null;
    if (contentType === 'TableBlock') {
        tableChildren = buildTableContentFromBlockEvent(blockEvent, schema);
        if (tableChildren && tableChildren.length > 0 && schema.nodes.table) {
            effectiveContentType = 'table';
        } else {
            // 如果模型不合法或 schema 缺少 table，退化为 BaseBlock
            effectiveContentType = 'BaseBlock';
        }
    }

    let contentChildren = undefined;
    if (tableChildren) {
        contentChildren = tableChildren;
    } else if (['BaseBlock', 'HeadingBlock', 'QuoteBlock', 'ListItemBlock'].includes(effectiveContentType)) {
        const builtChildren = buildContentFromBlockEvent(blockEvent, schema);
        if (builtChildren && builtChildren.length > 0) {
            contentChildren = builtChildren;
        }
    } else if (effectiveContentType === 'CodeBlock' && raw_content_fallback) {
        contentChildren = [schema.text(raw_content_fallback)];
    }

    let commandPosition = 'end';
    let commandReferencePos = null;
    const docSize = editor.state.doc.content.size;
    if (targetInsertPos === 0 || docSize === 0) {
        // 首块被删除后，位置零之前没有可供定位的参考块。
        commandPosition = 'start';
    } else if (targetInsertPos > 0 && targetInsertPos < docSize) {
        commandPosition = 'after';
        commandReferencePos = targetInsertPos - 1;
    }

    let success = false;
    try {
        success = editor.commands.createRootBlock({
            position: commandPosition,
            referencePos: commandReferencePos,
            contentType: effectiveContentType,
            blockAttrs: blockAttrs, 
            contentChildren: contentChildren,
            focusNewBlock: followCursor,
            scrollIntoView: followCursor,
        });
    } catch {
        return null;
    }

    if (success) {
        const nodeFinder = new NodeFinder(editor); // editor.nodeFinder might be better if already instantiated
        const insertedContentNodeInfo = nodeFinder.findNodeById(generatedContentNodeId);

        if (insertedContentNodeInfo) {
            let parentRootBlockPos = -1;
            let parentRootBlockSize = 0;
            editor.state.doc.nodesBetween(0, editor.state.doc.content.size, (node, pos) => {
                if (node.type.name === 'rootBlock') {
                    if (pos < insertedContentNodeInfo.pos && pos + node.nodeSize > insertedContentNodeInfo.pos) {
                        parentRootBlockPos = pos;
                        parentRootBlockSize = node.nodeSize;
                        return false; 
                    }
                }
            });

            if (parentRootBlockPos !== -1) {
                const newInsertPosition = parentRootBlockPos + parentRootBlockSize;
                return { newInsertPos: newInsertPosition };
            } else {
                const fallbackInsertPosition = editor.state.doc.content.size; 
                return { newInsertPos: fallbackInsertPosition }; 
            }
        } else {
            const fallbackInsertPosition = editor.state.doc.content.size; 
            return { newInsertPos: fallbackInsertPosition }; 
        }
    } else {
        return null; 
    }
}


/**
 * 从BlockEvent构建内容
 * @param {object} blockEvent - BlockEvent对象
 * @param {object} schema - ProseMirror schema
 * @returns {Array} - 内容节点数组
 */
function buildContentFromBlockEvent(blockEvent, schema) {
    const { structured_content, raw_content_fallback } = blockEvent;
    return (
        buildInlineNodesFromStructuredContent(structured_content, raw_content_fallback, schema) || []
    );
}

/**
 * 从 TableBlockEvent.attrs 中的 TableModel 构建 table 节点的子节点（若干 tableRow）。
 * 返回的数组将作为 table 节点的 children 传给 createRootBlock。
 */
function buildTableContentFromBlockEvent(blockEvent, schema) {
    const tableModel = blockEvent.attrs;
    if (!tableModel || typeof tableModel !== 'object') return null;

    const {
        with_header_row,
        header = [],
        rows = [],
    } = tableModel;

    const rowNodes = [];

    // 帮助函数：从 TableCellModel.content 构建 tableCellContentBlock 的 inline 内容
    const buildCellContentNode = (cellModel) => {
        if (!cellModel || !Array.isArray(cellModel.content)) return null;
        const fakeEvent = {
            structured_content: cellModel.content,
            raw_content_fallback: null,
        };
        const inlineNodes = buildContentFromBlockEvent(fakeEvent, schema);
        const contentBlockType = schema.nodes.tableCellContentBlock;
        if (!contentBlockType) return null;
        return contentBlockType.create({}, inlineNodes && inlineNodes.length > 0 ? inlineNodes : undefined);
    };

    const headerCellType = schema.nodes.tableHeader;
    const cellType = schema.nodes.tableCell;
    const rowType = schema.nodes.tableRow;

    if (!rowType || !cellType || !headerCellType) {
        return null;
    }

    // 表头行
    if (with_header_row && Array.isArray(header) && header.length > 0) {
        const headerCells = header
            .map(cellModel => {
                const contentNode = buildCellContentNode(cellModel);
                if (!contentNode) return null;
                return headerCellType.create({}, [contentNode]);
            })
            .filter(Boolean);
        if (headerCells.length > 0) {
            rowNodes.push(rowType.create({}, headerCells));
        }
    }

    // 数据行
    if (Array.isArray(rows)) {
        rows.forEach(rowModel => {
            if (!rowModel || !Array.isArray(rowModel.cells)) return;
            const cells = rowModel.cells
                .map(cellModel => {
                    const contentNode = buildCellContentNode(cellModel);
                    if (!contentNode) return null;
                    return cellType.create({}, [contentNode]);
                })
                .filter(Boolean);
            if (cells.length > 0) {
                rowNodes.push(rowType.create({}, cells));
            }
        });
    }

    return rowNodes;
}
