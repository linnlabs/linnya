<!-- apps/renderer/features/AiAssistant/ui/message/components/SmartCodeBlock.vue -->
<template>
  <div class="smart-code-block" :data-language="language" data-linnya-scrollbar-reveal-root>
    <!-- 语言显示标签 -->
    <div class="language-display">{{ displayLanguage }}</div>
    
    <!-- 悬停控制按钮 -->
    <!-- 能运行的代码块常显按钮，否则看不出它能运行。 -->
    <div class="code-controls" :class="{ 'is-pinned': runnable }">
      <button
        v-if="runnable"
        class="copy-button"
        type="button"
        :data-linnya-tooltip="runLabel"
        :aria-label="runLabel"
        @click="running = !running"
      >
        <CodeIcon v-if="running" />
        <PlayPauseIcon v-else :playing="false" />
      </button>
      <button
        class="copy-button"
        type="button"
        @click="copyCode"
        :data-linnya-tooltip="conversationMessage(copied ? 'conversation.code.copied' : 'conversation.code.copy')"
        :aria-label="conversationMessage('conversation.code.copy')"
      >
        <!-- 按下按钮后悬浮提示会被收起，复制结果必须画在按钮里。 -->
        <CopyIcon :copied="copied" />
      </button>
    </div>

    <!-- 代码内容区域 -->
    <CodePreview v-if="running && runnable" class="code-preview" :code="code" />
    <div v-else class="code-content" data-linnya-scrollbar-reveal="hover">
      <pre :data-language="language" spellcheck="false"><code :class="`language-${language} hljs`" v-html="highlightedCodeWithCursor"></code></pre>
    </div>
  </div>
</template>

<script setup lang="ts">
import { canRunCodePreview, CodePreview, useCopyFeedback } from '@linnya/renderer-ui';
import { computed, ref } from 'vue';
import { getLowlight } from '@/domains/editor/code-highlighting';
import { CodeIcon, CopyIcon, PlayPauseIcon } from '@linnya/renderer-ui/icons';
import { useConversationLocalization } from '../../useConversationLocalization';
/**
 * 功能 (What): 智能代码块组件，使用项目共享的lowlight配置进行语法高亮
 * 输入 (Input): code - 代码内容，language - 编程语言（可选），isStreaming - 是否正在流式传输（可选）
 * 输出 (Output): 渲染带复制功能和语法高亮的代码块，流式传输时显示光标
 * 副作用 (Side-effects): 可能修改剪贴板内容，调用语法高亮处理
 */

interface Props {
  code: string;
  language?: string;
  isStreaming?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
  language: 'plaintext',
  isStreaming: false
});

const { conversationMessage } = useConversationLocalization();
const running = ref(false);
/** 还在输出的代码不完整，运行起来只会反复报错重载。 */
const runnable = computed(() => !props.isStreaming && canRunCodePreview(props.language));
const runLabel = computed(() => conversationMessage(running.value ? 'conversation.code.showSource' : 'conversation.code.run'));

// 高亮语言由 Editor owner 统一注册，组件挂载不再改变共享语言表。
const lowlight = getLowlight();

/**
 * 功能 (What): 语言别名映射，确保常见的错误语言名称被正确映射
 * 输入 (Input): language - 原始语言名称
 * 输出 (Output): 映射后的正确语言名称
 * 副作用 (Side-effects): 无
 */
const normalizeLanguage = (language: string): string => {
  if (!language) return 'plaintext';

  const cleaned = language.trim().split(/\s|\{/)[0] || '';
  const langMap: Record<string, string> = {
    'types': 'typescript',  // 修复常见的截断问题
    'type': 'typescript',   // 修复截断问题
    'ts': 'typescript',     // TypeScript别名
    'js': 'javascript',     // JavaScript别名
    'py': 'python',         // Python别名
    'sh': 'bash',           // Shell别名
    'shell': 'bash',        // Shell别名
    'yml': 'yaml',          // YAML别名
    'md': 'markdown',       // Markdown别名
    'mermaid': 'plaintext'  // mermaid 未注册，回退纯文本
  };
  
  const normalized = cleaned.toLowerCase();
  return langMap[normalized] || normalized;
};

// 计算高亮后的HTML
const highlightedCode = computed(() => {
  if (!props.code) return '';
  
  try {
    const rawLanguage = props.language || 'plaintext';
    const language = normalizeLanguage(rawLanguage);
    
    // 特殊处理：plaintext 和空语言直接返回转义文本，不进行高亮
    if (!language || language === 'plaintext' || language === '') {
      return props.code.replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }

    if (!lowlight.listLanguages().includes(language)) {
      return props.code.replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }
    
    // 尝试进行语法高亮
    const result = lowlight.highlight(language, props.code);

    // 简单的 HAST Node 类型定义，避免使用 any
    type HNode = {
      type: 'text' | 'element' | string;
      value?: string;
      tagName?: string;
      properties?: { className?: string[] };
      children?: HNode[];
    };
    
    // HAST树转HTML字符串
    const toHtml = (nodes: HNode[]): string => {
      return nodes.map((node: HNode) => {
        if (node.type === 'text' && typeof node.value === 'string') {
          return node.value.replace(/</g, "&lt;").replace(/>/g, "&gt;");
        }
        if (node.type === 'element' && node.tagName) {
          const classNames = node.properties?.className ?? [];
          const classString = classNames.length > 0 ? ` class="${classNames.join(' ')}"` : '';
          const childrenHtml = node.children ? toHtml(node.children) : '';
          return `<${node.tagName}${classString}>${childrenHtml}</${node.tagName}>`;
        }
        return '';
      }).join('');
    };

    return toHtml(result.children as HNode[]);

  } catch (e) {
    console.warn(`[SmartCodeBlock] Highlighting failed for language "${props.language}", falling back to plain text.`, e);
    // 异常时回退到纯文本（做HTML转义）
    return props.code.replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }
});

// 包含流式传输光标的高亮代码
const highlightedCodeWithCursor = computed(() => {
  let html = highlightedCode.value;
  
  // 如果正在流式传输，添加光标
  if (props.isStreaming) {
    html += '<span class="streaming-cursor">|</span>';
  }
  
  return html;
});

// 语言选项配置（与 CodeBlockView 保持一致）
const languageOptions = [
  { value: 'javascript', text: 'JavaScript' },
  { value: 'js', text: 'JS' },
  { value: 'typescript', text: 'TypeScript' },
  { value: 'ts', text: 'TS' },
  { value: 'html', text: 'HTML' },
  { value: 'css', text: 'CSS' },
  { value: 'python', text: 'Python' },
  { value: 'java', text: 'Java' },
  { value: 'c', text: 'C' },
  { value: 'cpp', text: 'C++' },
  { value: 'csharp', text: 'C#' },
  { value: 'go', text: 'Go' },
  { value: 'rust', text: 'Rust' },
  { value: 'php', text: 'PHP' },
  { value: 'ruby', text: 'Ruby' },
  { value: 'swift', text: 'Swift' },
  { value: 'kotlin', text: 'Kotlin' },
  { value: 'sql', text: 'SQL' },
  { value: 'json', text: 'JSON' },
  { value: 'xml', text: 'XML' },
  { value: 'yaml', text: 'YAML' },
  { value: 'bash', text: 'Bash' },
  { value: 'shell', text: 'Shell' },
  { value: 'markdown', text: 'Markdown' },
  // 扩展语言支持
  { value: 'scala', text: 'Scala' },
  { value: 'r', text: 'R' },
  { value: 'powershell', text: 'PowerShell' },
  { value: 'dockerfile', text: 'Dockerfile' },
  { value: 'diff', text: 'Diff' },
];

// 计算属性
const displayLanguage = computed(() => {
  if (!props.language || props.language === 'plaintext') {
    return conversationMessage('conversation.code.plainText');
  }
  const found = languageOptions.find(opt => opt.value === props.language);
  const result = found ? found.text : (props.language || conversationMessage('conversation.code.plainText'));
  return result;
});

const { feedback: copied, show: showCopied } = useCopyFeedback(false);
const copyCode = async () => {
  try {
    await navigator.clipboard.writeText(props.code);
    showCopied(true);
  } catch (err) {
    console.error('[SmartCodeBlock] 复制失败:', err);
  }
};
</script>
