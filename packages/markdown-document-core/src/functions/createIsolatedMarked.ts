import { markdownEmphasisFlanking } from '@linnya/foundation';
import {
  Hooks,
  Lexer,
  Marked,
  Parser,
  Renderer,
  TextRenderer,
  Tokenizer,
  getDefaults,
  type MarkedExtension,
  type MarkedOptions,
  type MaybePromise,
  type Token,
  type TokensList,
  type marked,
} from 'marked';
import markedCjkFriendly from 'marked-cjk-friendly';

/** marked 17 的 prevChar 只给一个 UTF-16 码元。补回代理对，避免表情紧接反引号时漏认强调。 */
function previousCodePoint(src: string, maskedSrc: string, prevChar = ''): string {
  if (!/[\udc00-\udfff]/u.test(prevChar)) return prevChar;
  const end = maskedSrc.length - src.length;
  return maskedSrc.slice(end - 2, end);
}

/**
 * 给一个 MarkdownManager 单独一份 marked。
 *
 * 为什么：@tiptap/markdown 默认用全局 marked 单例，每建一个编辑器就把它的分词函数 use 登记上去，从不注销。
 * 分词函数闭包持有 MarkdownManager，进而持有全部扩展配置、编辑器和它所在的界面（例如关掉的画布），
 * 所以销毁的编辑器一个都回收不了；全局分词表也越来越长，每次解析都要逐个试。
 * 上游问题见 ueberdosis/tiptap#8316、#8772，把默认改成各用一份的 PR #8317 还没合并。
 *
 * 为什么不直接传 new Marked()：扩展的 marked 选项类型是全局导出的 typeof marked（可调用函数加静态成员），
 * Marked 实例不可调用，类型上传不进去。这里照 marked 自己顶层导出的写法包一层，但有两处不同，改时别照抄回去：
 * - use / setOptions 只改本实例，不同步到 marked 的模块级默认值；
 * - lexer 走本实例配置。MarkdownManager 解析嵌套内容时调用 lexer 不带选项，若用模块级 Lexer.lex 会丢掉本实例登记的分词函数。
 * parser 与 marked 自己的顶层导出一样直接用 Parser.parse：它的泛型签名接不上实例方法，而 MarkdownManager 不调用它。
 *
 * 上游合并 #8317 后可以删除可调用对象包装，保留独立实例上的中日韩分词配置。
 */
export function createIsolatedMarked(): typeof marked {
  const { tokenizer } = markedCjkFriendly();
  const instance = new Marked({
    tokenizer: {
      // 只把星号与双波浪交给 CJK 扩展。返回 false 由 marked 继续按原生规则分词，
      // 保留下划线的词内限制和单波浪下标的既有优先级。
      emStrong(src, maskedSrc, prevChar) {
        if (!src.startsWith('*')) return false;
        const token = tokenizer?.emStrong?.call(this, src, maskedSrc, previousCodePoint(src, maskedSrc, prevChar));
        if (!token) return token;
        // 以整个星号串左边的字符为准。变体选择符属于前一个字，不能单独算成可闭合的文字。
        let end = token.raw.length;
        while (token.raw[end - 1] === '*') end--;
        const boundary = markdownEmphasisFlanking(token.raw.slice(0, end), src.slice(token.raw.length));
        return boundary.canClose ? token : undefined;
      },
      del(src, maskedSrc, prevChar) {
        if (!src.startsWith('~~')) return false;
        const token = tokenizer?.del?.call(this, src, maskedSrc, previousCodePoint(src, maskedSrc, prevChar));
        // 分隔符不能紧贴内部空白。遇到嵌套的「~~外 ~~内~~ 外~~」时，内层起点不能用来关闭外层。
        if (!token) return token;
        return markdownEmphasisFlanking(token.text, src.slice(token.raw.length)).canClose ? token : false;
      },
    },
  });
  function isolated(src: string, options: MarkedOptions & { async: true }): Promise<string>;
  function isolated(src: string, options: MarkedOptions & { async: false }): string;
  function isolated(src: string, options?: MarkedOptions | null): string | Promise<string>;
  function isolated(src: string, options?: MarkedOptions | null): string | Promise<string> {
    return instance.parse(src, options);
  }
  // Marked 的 use / setOptions 每次都换一个新的 defaults 对象，MarkdownManager 建 Lexer 时读的是这里，必须跟着换。
  const setOptions = (options: MarkedOptions): typeof marked => {
    instance.setOptions(options);
    isolated.defaults = instance.defaults;
    return isolated;
  };
  isolated.options = setOptions;
  isolated.setOptions = setOptions;
  isolated.getDefaults = getDefaults;
  isolated.defaults = instance.defaults;
  isolated.use = (...extensions: MarkedExtension[]): typeof marked => {
    instance.use(...extensions);
    isolated.defaults = instance.defaults;
    return isolated;
  };
  isolated.walkTokens = (tokens: Token[] | TokensList, callback: (token: Token) => MaybePromise | MaybePromise[]) => instance.walkTokens(tokens, callback);
  isolated.parseInline = instance.parseInline;
  isolated.Parser = Parser;
  isolated.parser = Parser.parse;
  isolated.Renderer = Renderer;
  isolated.TextRenderer = TextRenderer;
  isolated.Lexer = Lexer;
  isolated.lexer = <ParserOutput = string, RendererOutput = string>(src: string, options?: MarkedOptions<ParserOutput, RendererOutput>): TokensList =>
    options ? Lexer.lex(src, options) : Lexer.lex(src, instance.defaults);
  isolated.Tokenizer = Tokenizer;
  isolated.Hooks = Hooks;
  isolated.parse = isolated;
  return isolated;
}
