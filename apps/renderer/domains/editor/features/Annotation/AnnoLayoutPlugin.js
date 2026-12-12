/**
 * AnnoLayoutPlugin.js
 * 
 * 批注布局插件 - 监听文档结构变化，触发批注位置重新计算
 * 基于 Tiptap 扩展机制实现
 * 
 * 主要职责：
 * 1. 监听整个文档的结构变化（增删块、内容变化导致高度变化等）
 * 2. 当检测到变化时，触发所有批注面板的位置重新计算
 * 3. 确保批注面板的位置始终与对应的块位置保持同步
 * 
 * 与 BlockEventHandler.js 的职责区分：
 * - AnnoLayoutPlugin: 监听全局文档结构变化，负责批注位置的视觉呈现 (UI层面)
 * - BlockEventHandler: 处理具体的块操作事件，维护批注数据的增删改 (数据层面)
 * 
 * 工作原理：
 * 使用 ProseMirror 的 appendTransaction 钩子，在文档变化后触发位置重新计算
 * 这是一个被动的监听机制，不直接处理批注数据本身，仅更新位置
 */

import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from 'prosemirror-state';
import { throttle } from 'lodash-es';

// 创建 Plugin Key
const annotationLayoutPluginKey = new PluginKey('annotationLayoutPlugin');

export const AnnotationLayoutPlugin = Extension.create({
  name: 'annotationLayoutPlugin',

  addOptions() {
    return {
      layoutManager: null, // 将通过选项注入layoutManager引用
      throttleDelay: 150   // 节流延迟时间(ms)
    };
  },

  addProseMirrorPlugins() {
    const layoutManager = this.options.layoutManager;
    let needsLayout = false;
    
    // 创建节流版本的重算函数
    const recalculatePositionsThrottled = throttle(() => {
      if (layoutManager && typeof layoutManager.recalculateAllPositions === 'function') {
        // 使用true参数，将面板重置到理想位置后处理重叠
        layoutManager.recalculateAllPositions(true);
      }
    }, this.options.throttleDelay);

    return [
      new Plugin({
        key: annotationLayoutPluginKey,
        
        // 在事务应用后检查是否需要重新计算位置
        appendTransaction: (transactions, oldState, newState) => {
          // pending 注入期间跳过布局重算，注入完成后由滚动/渲染自然触发
          const isPendingApply = transactions.some(tr => tr.getMeta('pendingRevisionApply'));
          if (isPendingApply) return null;

          // 仅在文档结构变化时触发
          const docChanged = transactions.some(tr => {
            // 检查是否有实际的文档变化
            if (!tr.docChanged) return false;
            
            // 优化：排除仅文本输入和简单删除的事务
            // 这些操作通常不会影响块的位置
            const inputType = tr.getMeta('inputType');
            if (inputType === 'insertText' || 
                inputType === 'deleteContentBackward' ||
                inputType === 'deleteContentForward') {
              // 文本输入和简单删除通常不会影响块的位置
              return false;
            }

            return true;
          });
          
          needsLayout ||= docChanged;
          return null;
        },

        // appendTransaction 期间视图还没接收新文档。等 ProseMirror 更新 DOM 后再测量。
        view() {
          return {
            update() {
              if (!needsLayout) return;
              needsLayout = false;
              recalculatePositionsThrottled();
            },
            destroy() {
              needsLayout = false;
              recalculatePositionsThrottled.cancel();
            },
          };
        },
      })
    ];
  }
});

/**
 * 这个插件与 BlockEventHandler.js 协同工作：
 * - BlockEventHandler 处理特定的块操作事件（删除、移动、复制等），确保批注数据一致性
 * - AnnoLayoutPlugin 处理所有可能导致批注位置变化的文档结构变化
 * 
 * 两者是互补关系：
 * 1. BlockEventHandler 能处理特定操作的数据维护，但可能漏掉一些隐式的位置变化
 * 2. AnnoLayoutPlugin 能捕获所有位置变化，但不具备数据维护的业务逻辑
 */

// 导出默认对象便于导入
export default AnnotationLayoutPlugin; 