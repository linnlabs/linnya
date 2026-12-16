use crate::containers::{match_containers, parse_list_item, Container, LineCursor};
use crate::fenced_code::first_line;
use crate::model::{BlockEvent, BlockType};
use pulldown_cmark::{Event, Parser, Tag};

#[derive(Debug, Clone, PartialEq)]
enum End {
    RawText,
    Comment(usize),
    Delimiter(&'static str),
    Blank,
}

#[derive(Debug, Clone, PartialEq)]
pub(crate) struct HtmlBlock {
    source: String,
    start: usize,
    end: End,
    standalone_break: bool,
}

pub(super) enum Opening {
    Block(HtmlBlock),
    MultilineTag(usize),
    Incomplete,
}

/// 工作区是平铺的根块，引用符、列表标记和续行缩进必须随原始范围保存。
/// 容器游标只用于识别起止，不以去掉前缀的文本重建正文。
pub(super) fn open(
    mut cursor: LineCursor<'_>,
    containers: &mut Vec<Container>,
    idle: bool,
    input: &str,
    consumed: usize,
    is_final: bool,
) -> Option<Opening> {
    let mut starts_item = false;
    while let Some(item) = parse_list_item(&cursor) {
        starts_item = true;
        containers.push(Container::ListItem(item.content_indent));
        cursor = item.after_indent_cursor;
        while cursor.try_consume_blockquote() {
            containers.push(Container::BlockQuote);
        }
    }
    if cursor.peek_indent_columns() > 3 {
        return None;
    }
    let rest = cursor.rest_string();
    let line = rest.trim_start_matches(' ');
    let tag = line.strip_prefix('<')?;
    // 让同一解析库决定合法标签、第 6 类标签表和第 7 类不能中断段落的规则。
    let at_start = idle || starts_item;
    if !starts_block(line, at_start) {
        if !at_start || !tag.as_bytes().first()?.is_ascii_alphabetic() {
            return None;
        }
        return multiline_tag(line, containers, input, consumed, is_final);
    }
    let name = tag.split([' ', '\t', '>']).next()?.to_ascii_lowercase();
    let end = if matches!(name.as_str(), "pre" | "script" | "style" | "textarea") {
        End::RawText
    } else if tag.starts_with("!--") {
        End::Comment(cursor.byte_pos())
    } else if tag.starts_with('?') {
        End::Delimiter("?>")
    } else if tag.starts_with("![CDATA[") {
        End::Delimiter("]]>")
    } else if tag.starts_with('!') {
        End::Delimiter(">")
    } else {
        End::Blank
    };
    Some(Opening::Block(HtmlBlock {
        source: String::new(),
        start: 0,
        end,
        standalone_break: containers.is_empty()
            && matches!(
                line.trim_end().to_ascii_lowercase().as_str(),
                "<br>" | "<br/>" | "<br />"
            ),
    }))
}

pub(super) fn starts_block(line: &str, at_start: bool) -> bool {
    if !line.trim_start_matches(' ').starts_with('<') {
        return false;
    }
    let prefix = if at_start { "" } else { "p\n" };
    Parser::new(&format!("{prefix}{line}"))
        .any(|event| matches!(event, Event::Start(Tag::HtmlBlock)))
}

/// 这里只定位可能的结束符，标签是否合法仍由解析库判定。属性引号中的 `>` 不是标签结尾。
fn reaches_tag_end(line: &str, quote: &mut Option<u8>) -> bool {
    for byte in line.bytes() {
        match *quote {
            Some(q) if q == byte => *quote = None,
            None if matches!(byte, b'\'' | b'"') => *quote = Some(byte),
            None if byte == b'>' => return true,
            _ => {}
        }
    }
    false
}

/// 跨行属性属于额外接纳的独占标签。先验证完整标签，避免把一行 `>` 当成空引用。
/// 仅在语法探测副本中折行，失败时由原分块流程重新解释所有行。
fn multiline_tag(
    first: &str,
    containers: &[Container],
    input: &str,
    mut offset: usize,
    is_final: bool,
) -> Option<Opening> {
    let mut quote = None;
    if reaches_tag_end(first, &mut quote) {
        return None;
    }
    let mut candidate = first.to_owned();
    while let Some((line, n)) = first_line(&input[offset..], is_final) {
        let (matched, cursor) = match_containers(line, containers);
        if matched != containers.len() || cursor.is_blank() {
            return None;
        }
        let body = cursor.rest_string();
        if quote.is_none() && body.trim_start().starts_with('<') {
            return None;
        }
        candidate.push(' ');
        candidate.push_str(&body);
        offset += n;
        if reaches_tag_end(&body, &mut quote) {
            return starts_block(&candidate, true).then_some(Opening::MultilineTag(offset));
        }
    }
    (!is_final).then_some(Opening::Incomplete)
}

impl HtmlBlock {
    pub(super) fn set_start(&mut self, start: usize) {
        self.start = start;
    }

    pub(super) fn ends_before(&self, cursor: &LineCursor<'_>) -> bool {
        self.end == End::Blank && cursor.is_blank()
    }

    pub(super) fn consume(&mut self, raw: &str, prefix: usize) -> bool {
        // 批注交给宿主解析，不能把容器前缀误写入批注内容。
        if let End::Comment(first_prefix) = self.end {
            let start = if self.source.is_empty() {
                first_prefix
            } else {
                prefix
            };
            self.source.push_str(&raw[start..]);
            return raw.contains("-->");
        }
        self.source.push_str(raw);
        match self.end {
            End::Blank | End::Comment(_) => false,
            End::Delimiter(marker) => raw.contains(marker),
            End::RawText => {
                let lower = raw.to_ascii_lowercase();
                ["</pre>", "</script>", "</style>", "</textarea>"]
                    .iter()
                    .any(|tag| lower.contains(tag))
            }
        }
    }

    pub(super) fn finish(self, events: &mut Vec<BlockEvent>) {
        let body = without_separator(&self.source);
        // 单独的 <br> 是工作区为边缘 hardBreak 写出的合法段落。
        if matches!(self.end, End::Comment(_)) {
            events.push(super::StreamingParserCore::html_comment_event(body));
        } else if self.standalone_break && !body.contains('\n') {
            super::StreamingParserCore::flush_base_paragraph(events, &mut body.to_owned());
        } else {
            events.push(event(&self.source, self.start));
        }
    }
}

fn without_separator(raw: &str) -> &str {
    raw.strip_suffix("\r\n")
        .or_else(|| raw.strip_suffix('\n'))
        .unwrap_or(raw)
}

pub(super) fn event(raw: &str, start: usize) -> BlockEvent {
    BlockEvent {
        block_type: BlockType::HtmlBlock,
        raw_content_fallback: Some(without_separator(raw).to_owned()),
        structured_content: None,
        language: None,
        level: None,
        list_type: None,
        list_level: None,
        attrs: Some(serde_json::json!({ "sourceStart": start })),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::streaming::StreamingParserCore;

    fn parse<'a>(chunks: impl IntoIterator<Item = &'a str>) -> Vec<BlockEvent> {
        let mut core = StreamingParserCore::new();
        let mut events = Vec::new();
        for chunk in chunks {
            events.extend(core.process_chunk(chunk));
        }
        events.extend(core.finalize_parsing());
        events
    }

    #[test]
    fn raw_ranges_survive_every_split_and_container_exit() {
        for (raw, separator) in [
            ("  <PRE>\r\n\r\n # 中文\r\n</Pre> tail  ", "\n"),
            ("<script>\n\n</style> tail", "\n"),
            ("<?xml\n\n?> end", "\n"),
            ("<!DOCTYPE\n html> tail", "\n"),
            ("<![CDATA[\n\n]]> end", "\n"),
            ("<table>\n| x |\n|---|\n<!-- raw -->\n</table>  ", "\n\n"),
            ("<custom-tag a='b'>\n# literal", "\n\n"),
            ("> <div>\n>   - 保留\n> </div>", "\n"),
            (
                "- > <details>\n  > <summary>标题</summary>\n  > </details>",
                "\n",
            ),
            ("> 1. <script>\n>    x", "\n"),
            ("<img\n   src=\"x\"\n>  ", "\n"),
            ("<img title='a > b'\n  alt=\"说明\"\n>", "\n"),
            ("<br class='space'>", "\n\n"),
            ("> <img\n>   alt=\"x\"\n> >", "\n"),
        ] {
            let prefix = "前😀\n\n";
            let text = format!("{prefix}{raw}{separator}# 后");
            let events = parse([text.as_str()]);
            assert_eq!(events.len(), 3, "{text}: {events:?}");
            assert_eq!(events[1].block_type, BlockType::HtmlBlock);
            assert_eq!(events[1].raw_content_fallback.as_deref(), Some(raw));
            assert_eq!(
                events[1].attrs.as_ref().unwrap()["sourceStart"],
                prefix.encode_utf16().count()
            );
            let expected = serde_json::to_value(events).unwrap();
            for (at, _) in text.char_indices() {
                assert_eq!(
                    serde_json::to_value(parse([&text[..at], &text[at..]])).unwrap(),
                    expected
                );
            }
            let chars: Vec<_> = text
                .char_indices()
                .map(|(i, c)| &text[i..i + c.len_utf8()])
                .collect();
            assert_eq!(serde_json::to_value(parse(chars)).unwrap(), expected);
        }
    }

    #[test]
    fn interruption_and_comment_boundaries() {
        for paragraph in ["> text\n> <span>\n> end", "- text\n  <span>\n  end"] {
            assert!(!parse([paragraph])
                .iter()
                .any(|e| e.block_type == BlockType::HtmlBlock));
        }
        for block in [
            "> text\n>\n> <span>",
            "- item\n\n  <span>",
            "> text\n<span>",
            "- text\n  <div>",
        ] {
            assert_eq!(
                parse([block]).last().unwrap().block_type,
                BlockType::HtmlBlock
            );
        }
        let events = parse(["text\n<span>\nmore\n<div>\n<!-- inner -->\n\n<!-- outer\n-->\n<br>"]);
        assert_eq!(
            events
                .iter()
                .map(|e| e.block_type.clone())
                .collect::<Vec<_>>(),
            vec![
                BlockType::BaseBlock,
                BlockType::HtmlBlock,
                BlockType::HtmlComment,
                BlockType::BaseBlock
            ]
        );
        assert_eq!(
            events[1].raw_content_fallback.as_deref(),
            Some("<div>\n<!-- inner -->")
        );
        let comments = parse(["> <!-- note\n> still note -->\n- <!-- two -->"]);
        assert_eq!(
            comments[0].raw_content_fallback.as_deref(),
            Some("<!-- note\nstill note -->")
        );
        assert_eq!(comments[1].block_type, BlockType::HtmlComment);
        let table = parse(["| A |\n|---|\n| <b>x</b> |\n<div>a | b\n</div>"]);
        assert_eq!(table[0].block_type, BlockType::TableBlock);
        assert_eq!(
            table[1].raw_content_fallback.as_deref(),
            Some("<div>a | b\n</div>")
        );
    }
}
