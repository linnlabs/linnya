#![allow(dead_code)]
#![allow(unused_variables)]
#![allow(unused_imports)]

use serde::Serialize;
use wasm_bindgen::prelude::*;
use pulldown_cmark::{html as pulldown_html, Options as PulldownOptions, Parser as PulldownParser};
use regex::Regex;
use once_cell::sync::Lazy;

mod containers;
mod model;
mod fenced_code;
#[cfg(test)]
mod fenced_code_tests;
#[cfg(test)]
mod image_math_tests;
mod inline;
mod streaming;
mod table;

use crate::model::{BlockEvent, BlockType, ContentFragment, Mark};

// --------- Regex 定义 ---------
// CommonMark 块级前导空白只认 ASCII 空格与制表符，不得用 `\s` 把中文全角空格（U+3000）当成缩进。
static HEADING_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"^[ \t]*(?P<level>#{1,6})[ \t]+(?P<content>.+)").unwrap());
static QUOTE_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"^[ \t]*>[ \t]*(?P<content>.*)").unwrap());
// Basic list item regex, does not handle indentation or complex nesting here.
// That level of detail might be better handled by pulldown_cmark on the extracted block content if needed.
// 支持：
// - 无序列表：-, *, +
// - 有序列表：1. / 1)
static LIST_ITEM_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"^(?P<indent>[ \t]*)(?P<marker>[-*+]|\d+[.)])[ \t]+(?P<content>.*)").unwrap());
static HR_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"^[ \t]*(?:-{3,}|_{3,}|\*{3,})[ \t]*$").unwrap());
static HTML_COMMENT_START_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?m)^[ ]{0,3}<!--").unwrap());
// LaTeX Block: For $$...$$ or \\[...\]
// Using (?s) for DOTALL to match across newlines.
// Using non-greedy .*? for the content.

// LaTeX 块的正则表达式定义
static BLOCK_LATEX_RE_DOLLAR: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?s)^[ \t]*\$\$(?P<content>.*?)\$\$").unwrap());
static BLOCK_LATEX_RE_BRACKET: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?s)^[ \t]*\\\[(?P<content>.*?)\\\]").unwrap());
static BLOCK_LATEX_EQUATION_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?s)^[ \t]*\\begin\{equation\}(?P<content>.*?)\\end\{equation\}").unwrap());

// LaTeX块开始标记的正则表达式
static LATEX_START_DOLLAR_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"^[ \t]*\$\$").unwrap());
static LATEX_START_BRACKET_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"^[ \t]*\\\[").unwrap());
static LATEX_START_EQUATION_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"^[ \t]*\\begin\{equation\}").unwrap());

// LaTeX块结束标记的正则表达式
static LATEX_END_DOLLAR_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"\$\$\s*").unwrap());
static LATEX_END_BRACKET_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"\\]\s*").unwrap());
static LATEX_END_EQUATION_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"\end\{equation\}\s*").unwrap());

// 列表编号由 parser 记录，导出不能从已经剥掉 marker 的正文猜回。
fn list_item_attributes(marker: &str, blank_before: bool) -> serde_json::Value {
    let start = marker.trim_end_matches(['.', ')']).parse::<u32>().ok();
    serde_json::json!({ "start": start, "marker": marker.chars().last().map(|c| c.to_string()), "separatorBefore": if blank_before { "loose" } else { "tight" } })
}

// 间隔只对相邻列表项有效；段落后的首项使用 canonical loose，避免读回后产生伪修订。
fn promote_standalone_images(events: &mut [BlockEvent]) {
    for event in events {
        if event.block_type != BlockType::BaseBlock { continue; }
        if let Some(fragments) = &event.structured_content {
            if fragments.len() == 1 && fragments[0].r#type == "image" && fragments[0].marks.is_empty() {
                event.block_type = BlockType::ImageBlock;
                event.attrs = fragments[0].attrs.clone();
                event.structured_content = None;
                event.raw_content_fallback = None;
            }
        }
    }
}

fn normalize_list_spacing(events: &mut [BlockEvent], previous_is_list: &mut bool) {
    for event in events {
        if event.block_type == BlockType::HtmlComment { continue; }
        let is_list = event.block_type == BlockType::ListItemBlock;
        if is_list && !*previous_is_list {
            if let Some(attrs) = event.attrs.as_mut() {
                attrs["separatorBefore"] = serde_json::json!("loose");
            }
        }
        *previous_is_list = is_list;
    }
}

// BlockState / LatexType / DelimMatcher 已迁移到 streaming 模块，由 StreamingParserCore 内部使用。

// --------- StreamingParser 结构体 ---------
#[wasm_bindgen]
pub struct StreamingParser {
    core: crate::streaming::StreamingParserCore,
}

#[wasm_bindgen]
impl StreamingParser {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        StreamingParser {
            core: crate::streaming::StreamingParserCore::new(),
        }
    }

    pub fn process_chunk(&mut self, chunk: &str) -> Result<JsValue, JsValue> {
        let events = self.core.process_chunk(chunk);
        let serializer = serde_wasm_bindgen::Serializer::json_compatible();
        events.serialize(&serializer).map_err(|e| e.into())
    }

    pub fn finalize_parsing(&mut self) -> Result<JsValue, JsValue> {
        let events = self.core.finalize_parsing();
        let serializer = serde_wasm_bindgen::Serializer::json_compatible();
        events.serialize(&serializer).map_err(|e| e.into())
    }
}

// --------- Legacy parse_markdown & helper ---------
#[wasm_bindgen]
pub fn parse_markdown(markdown_input: &str, mode: &str) -> Result<JsValue, JsValue> {
    if mode == "html" {
        Ok(JsValue::from_str(&render_markdown_html(markdown_input)))
    } else if mode == "blocks" {
        let events = legacy_parse_lines_to_block_events(markdown_input);
        serde_wasm_bindgen::to_value(&events).map_err(|e| e.into())
    } else {
        Err(JsValue::from_str("Invalid mode specified. Use 'html' or 'blocks'."))
    }
}

fn render_markdown_html(markdown_input: &str) -> String {
    let options = inline::inline_options() | PulldownOptions::ENABLE_TABLES;
    let mut output = String::new();
    pulldown_html::push_html(&mut output, PulldownParser::new_ext(markdown_input, options));
    output
}

fn legacy_parse_lines_to_block_events(markdown_input: &str) -> Vec<BlockEvent> {
    let mut core = crate::streaming::StreamingParserCore::new();
    let mut block_events = core.process_chunk(markdown_input);
    block_events.extend(core.finalize_parsing());
    block_events
}

#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(js_namespace = console)]
    fn log(s: &str);
}

#[wasm_bindgen(start)]
pub fn main_js() -> Result<(), JsValue> {
    // 设置 panic hook 以便在 WASM panic 时将错误输出到 JS console
    #[cfg(feature = "console_error_panic_hook")]
    console_error_panic_hook::set_once();

    log("parser-wasm: Rust module successfully started via main_js().");
    Ok(())
}

#[allow(unused)]
fn console_log(message: &str) {
    log(message);
}

#[cfg(test)]
mod tests {
    use super::*;

    // 基础块解析测试：验证 legacy 行级解析不会 panic，且能解析出一个 HeadingBlock
    #[test]
    fn legacy_blocks_parse_simple_heading() {
        let input = "# Title";
        let events = legacy_parse_lines_to_block_events(input);
        assert_eq!(events.len(), 1);
        assert_eq!(events[0].block_type, BlockType::HeadingBlock);
        assert_eq!(events[0].raw_content_fallback.as_deref(), Some("Title"));
    }

    #[test]
    fn legacy_blocks_preserve_multiline_html_comment() {
        let input = "Paragraph\n<!-- note\nwith blank lines\n-->";
        let events = legacy_parse_lines_to_block_events(input);

        assert_eq!(events.len(), 2);
        assert_eq!(events[1].block_type, BlockType::HtmlComment);
        assert_eq!(
            events[1].raw_content_fallback.as_deref(),
            Some("<!-- note\nwith blank lines\n-->")
        );
    }

    // 列表解析测试：验证 legacy 解析能区分有序/无序列表，并输出 list_type/list_level
    #[test]
    fn legacy_blocks_parse_lists_set_list_type_and_level() {
        let input = "1. Ordered\n2) Ordered2\n- Bullet\n  - IndentBullet";
        let events = legacy_parse_lines_to_block_events(input);
        assert_eq!(events.len(), 4);

        assert_eq!(events[0].block_type, BlockType::ListItemBlock);
        assert_eq!(events[0].list_type.as_deref(), Some("ordered"));
        assert_eq!(events[0].list_level, Some(0));

        assert_eq!(events[1].block_type, BlockType::ListItemBlock);
        assert_eq!(events[1].list_type.as_deref(), Some("ordered"));
        assert_eq!(events[1].list_level, Some(0));

        assert_eq!(events[2].block_type, BlockType::ListItemBlock);
        assert_eq!(events[2].list_type.as_deref(), Some("bullet"));
        assert_eq!(events[2].list_level, Some(0));

        assert_eq!(events[3].block_type, BlockType::ListItemBlock);
        assert_eq!(events[3].list_type.as_deref(), Some("bullet"));
        assert_eq!(events[3].list_level, Some(1));
    }

    #[test]
    fn html_closes_cjk_marks_without_relaxing_english_punctuation() {
        let input = "**注意：**用*`code`*命令，~~旧价：~~新价。foo~~bar:~~baz";
        assert_eq!(
            render_markdown_html(input),
            "<p><strong>注意：</strong>用<em><code>code</code></em>命令，<del>旧价：</del>新价。foo~~bar:~~baz</p>\n"
        );
    }

    #[test]
    fn streamed_cjk_emphasis_matches_blocks_at_every_character_boundary() {
        let input = "- 他说***“可以”***然后走了\n- ~~旧价：~~新价\n\n葛\u{e0100}**`code`**字";
        let expected = legacy_parse_lines_to_block_events(input);
        let strike = expected[1].structured_content.as_ref().unwrap();
        assert_eq!(strike[0].text.as_deref(), Some("旧价："));
        assert_eq!(strike[0].marks[0].r#type, "strike");
        assert!(strike[1].marks.is_empty());

        // 流式切分可以落在变体选择符之前、连续星号之间或闭合符与下一个汉字之间。
        let expected = serde_json::to_value(expected).unwrap();
        for (split, _) in input.char_indices() {
            let mut core = streaming::StreamingParserCore::new();
            let mut events = core.process_chunk(&input[..split]);
            events.extend(core.process_chunk(&input[split..]));
            events.extend(core.finalize_parsing());
            assert_eq!(serde_json::to_value(events).unwrap(), expected, "split {split}");
        }
    }
}
