// src/renderer/extensions/annotation/position/PanelOverlapDetector.js
/**
 * PanelOverlapDetector.js (已重构)
 *
 * 面板重叠检测器 - 负责检测和处理面板重叠情况
 * 使用 annotationStore 作为数据源和更新目标
 */

import { nextTick } from 'vue';
import { getBlockPosIndex } from '../../../extensions/position/blockPosIndex';
import { resolveAnnotationRootBlockId } from '../functions/rootBlockIdResolver';
import { calculateAnnotationPanelIdealPosition } from './calculateAnnotationPanelIdealPosition';

// 辅助函数：确保精度一致
const standardizePrecision = (num) => Math.round(num * 10) / 10;

// 修改构造函数，接收 annotationStore 和 editor 参数
export function createPanelOverlapDetector(panelFinder, annotationStore, editor) {
  // 最小面板间隔
  const MIN_PANEL_GAP = 10;

  // 卡片切回列会重建面板，按挂载元素缓存，避免同一条批注继续使用旧列宽下的高度。
  let panelHeightCache = new WeakMap();
  
  // --- IntersectionObserver 逻辑 ---
  const visibleBlockIds = new Set();
  const observedBlockElements = new Set();
  let observer = null;
  let observerRoot = null;

  const handleIntersection = (entries) => {
    entries.forEach(entry => {
      const blockId = entry.target.dataset.id;
      if (blockId) {
        if (entry.isIntersecting) {
          visibleBlockIds.add(blockId);
        } else {
          visibleBlockIds.delete(blockId);
        }
      }
    });
  };

  const ensureObserver = () => {
    const nextRoot = panelFinder.findEditorShell();
    if (!nextRoot) return null;
    if (observer && observerRoot === nextRoot) return observer;

    observer?.disconnect();
    visibleBlockIds.clear();
    observerRoot = nextRoot;
    observer = new IntersectionObserver(handleIntersection, {
      root: nextRoot,
      rootMargin: '100px 0px',
      threshold: 0
    });
    observedBlockElements.forEach(element => observer.observe(element));
    return observer;
  };

  function getPanelHeight(annotationId) {
    const panel = panelFinder.findAnnotationPanel(annotationId);
    if (!panel) return 120;
    const cached = panelHeightCache.get(panel);
    // 同一元素也会跨列宽档位复用。换行数可能已改变，即使内容没有发出编辑事件。
    const width = panel.offsetWidth;
    if (cached && cached.width === width) return cached.height;

    const height = panelFinder.getElementRect(panel).height;
    if (height <= 0) return 120;
    panelHeightCache.set(panel, { width, height });
    return height;
  }

  function cleanupAnnotationHeight(annotationId) {
    const panel = panelFinder.findAnnotationPanel(annotationId);
    if (panel) panelHeightCache.delete(panel);
  }

  /**
   * 获取块在文档中的位置（通过 blockPosIndex 缓存实现 O(1) 查找）
   * @param {string} blockId 块 ID
   * @returns {number} 块在文档中的位置，如果找不到则返回 Infinity
   */
  const getBlockPositionInDocument = (blockId) => {
    if (!editor || !editor.state) {
      console.warn('[PanelOverlapDetector] getBlockPositionInDocument: editor is missing or invalid.');
      return Infinity;
    }
    const rootBlockId = resolveAnnotationRootBlockId(editor, blockId) || blockId;
    const index = getBlockPosIndex(editor.state.doc);
    const pos = index.get(rootBlockId);
    if (pos !== undefined) return pos;

    console.warn(`[PanelOverlapDetector] getBlockPositionInDocument: Block position not found for ID: ${blockId}`);
    return Infinity;
  };

  /**
   * 处理面板重叠 (负责所有 Top 位置的计算与更新)
   * @returns {Promise<boolean>} - 是否处理了重叠情况
   */
  const handlePanelOverlaps = async () => {
    // 先等整列更新完毕，再统一读取块位置和面板高度。
    await nextTick();
    // 获取当前 annotations
    const annotationsRef = annotationStore?.annotations;
    let currentAnnotations = [];
    if (annotationsRef) {
        const value = typeof annotationsRef.value !== 'undefined' ? annotationsRef.value : annotationsRef;
        if (Array.isArray(value)) {
            currentAnnotations = [...value];
        } else {
             console.warn('[PanelOverlapDetector] annotationStore.annotations is not an array or ref to array.');
        }
    } else {
        console.warn('[PanelOverlapDetector] annotationStore or annotations not available.');
    }

    if (currentAnnotations.length === 0) {
      return false;
    }

    // Sorting logic
    if (editor && editor.state) {
      const blockPositions = new Map();
      for (const { blockId } of currentAnnotations) {
        if (!blockPositions.has(blockId)) blockPositions.set(blockId, getBlockPositionInDocument(blockId));
      }

      currentAnnotations.sort((a, b) => {
        const posA = blockPositions.get(a.blockId);
        const posB = blockPositions.get(b.blockId);
        if (posA === Infinity && posB === Infinity) return 0; // Both not found
        if (posA === Infinity) return 1; // a goes after b
        if (posB === Infinity) return -1; // b goes after a
        if (posA === posB) {
            // Fallback to top sort if blocks are the same or positions identical (unlikely for different blocks)
            return (a.position?.top ?? 0) - (b.position?.top ?? 0);
        }
        return posA - posB;
      });
    } else {
      console.warn('[PanelOverlapDetector] Editor not available, sorting based on current top position.');
      currentAnnotations.sort((a, b) => (a.position?.top ?? 0) - (b.position?.top ?? 0));
    }

    // 排序后每个面板的最终位置只依赖前面已排好的底边。下界单调递增，
    // 因而不用为每条批注重新遍历所有前序面板，也无需多轮迭代。离屏面板同样参与。
    const changes = [];
    let minTop = 0;
    for (const [index, annotation] of currentAnnotations.entries()) {
      const ideal = calculateAnnotationPanelIdealPosition({
        blockId: annotation.blockId,
        editor,
        panelFinder,
      });
      const current = annotation.position;
      const top = standardizePrecision(Math.max(minTop, ideal ? parseFloat(ideal.top) : current.top));
      const left = ideal ? parseFloat(ideal.left) : standardizePrecision(current.left);
      if (top !== standardizePrecision(current.top) || left !== standardizePrecision(current.left)) {
        changes.push({ id: annotation.id, position: { top, left } });
      }
      if (index + 1 < currentAnnotations.length) {
        const bottom = standardizePrecision(top + getPanelHeight(annotation.id));
        minTop = standardizePrecision(bottom + MIN_PANEL_GAP);
      }
    }

    // 测量与写入分开，不让中间位置触发下一条批注的重排。
    await Promise.all(changes.map(({ id, position }) => annotationStore.updateAnnotation(id, { position })));
    return changes.length > 0;
  };

  /**
   * 重新计算所有面板位置
   * @param {boolean} resetToIdeal - 是否重置到理想位置
   */
  const recalculateAllPanelPositions = async (resetToIdeal = true) => {
    const annotationsRef = annotationStore?.annotations;
    let currentAnnotations = [];
    if (annotationsRef) {
        const value = typeof annotationsRef.value !== 'undefined' ? annotationsRef.value : annotationsRef;
        if (Array.isArray(value)) {
            currentAnnotations = [...value];
        } else {
             console.warn('[PanelOverlapDetector] recalculateAllPanelPositions: annotations not an array.');
        }
    } else {
        console.warn('[PanelOverlapDetector] recalculateAllPanelPositions: annotationStore not available.');
    }

    if (currentAnnotations.length === 0) {
      return;
    }
    
    // --- 优化：根据场景选择要处理的批注 ---
    const annotationsToProcess = !resetToIdeal
      ? currentAnnotations.filter(anno => visibleBlockIds.has(anno.blockId))
      : currentAnnotations;

    // ✅ 修改：只更新 Left 值 (Top 值全权交给 handlePanelOverlaps)
    // 之前这里也更新 Top，会导致和 handlePanelOverlaps 冲突（先重置再避让，导致跳动）
    const updatePromises = [];
    for (const annotation of annotationsToProcess) {
      if (resetToIdeal && (annotation.state === 'editing' || annotation.state === 'creating')) {
        continue;
      }
      
      const idealPositionCSS = calculateAnnotationPanelIdealPosition({
        blockId: annotation.blockId,
        editor,
        panelFinder,
      });
      if (idealPositionCSS) {
        // 在重置模式下，更新 left 值
        const idealLeft = resetToIdeal ? standardizePrecision(parseFloat(idealPositionCSS.left)) : annotation.position.left;
        
        // 仅当 Left 变化时才更新
        if (resetToIdeal && standardizePrecision(annotation.position.left) !== idealLeft) {
          updatePromises.push(
            annotationStore.updateAnnotation(annotation.id, {
              position: { top: annotation.position.top, left: idealLeft } // Top 保持不变
            })
          );
          cleanupAnnotationHeight(annotation.id);
        }
      }
    }

    if (updatePromises.length > 0) {
      await Promise.all(updatePromises);
      await nextTick();
    }

    // ✅ 修改：无条件调用 handlePanelOverlaps
    // 现在 handlePanelOverlaps 负责所有面板（包括单个面板）的 Top 定位
    await handlePanelOverlaps();
  };

  // 清理与特定批注相关的内部状态 (主要是高度缓存)
  const invalidateCacheForAnnotation = (annotationId) => {
    cleanupAnnotationHeight(annotationId);
  }

  // 整体清理 (如果需要)
  const cleanup = () => {
    panelHeightCache = new WeakMap();
    visibleBlockIds.clear();
    observedBlockElements.clear();
    observer?.disconnect();
    observer = null;
    observerRoot = null;
  }

  return {
    handlePanelOverlaps,
    recalculateAllPanelPositions,
    invalidateCacheForAnnotation, // 暴露给 Calculator/Manager
    cleanup, // 暴露给 Calculator/Manager
    // +++ 新增：暴露 observer 的接口 +++
    observeBlock: (element) => {
      if (element instanceof Element) {
        const editorRoot = panelFinder.findEditorRoot();
        if (!editorRoot?.contains(element)) return;
        observedBlockElements.add(element);
        ensureObserver()?.observe(element);
      }
    },
    unobserveBlock: (element) => {
      if (element instanceof Element) {
        observedBlockElements.delete(element);
        observer?.unobserve(element);
        const blockId = element.dataset.id;
        if (blockId) visibleBlockIds.delete(blockId);
      }
    }
  };
}
