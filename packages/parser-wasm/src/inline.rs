use std::collections::HashMap;
use std::sync::atomic::{AtomicUsize, Ordering as AtomicOrdering};

use pulldown_cmark::{
    Event as PulldownEvent, Options as PulldownOptions, Parser as PulldownParser,
    Tag as PulldownTag,
};
use serde_json::Value as JsonValue;

use crate::model::{ContentFragment, Mark};

// 内联元素 ID 生成器，用于生成唯一的 inlineLatex 等节点 id
static INLINE_ELEMENT_ID_COUNTER: AtomicUsize = AtomicUsize::new(0);

fn generate_inline_element_id(prefix: &str) -> String {
    let count = INLINE_ELEMENT_ID_COUNTER.fetch_add(1, AtomicOrdering::SeqCst);
    format!("{}-{}", prefix, count)
}

/// 开闭事件需要保留嵌套深度，片段的 marks 则表达当前生效的样式集合。
/// 按完整 Mark（含属性）比较，避免把不同链接等具有独立语义的样式合并。
fn project_active_marks(mark_stack: &[Mark]) -> Vec<Mark> {
    let mut active_marks = Vec::with_capacity(mark_stack.len());
    for mark in mark_stack {
        if !active_marks.contains(mark) {
            active_marks.push(mark.clone());
        }
    }
    active_marks
}

/// HTML 和正文必须在分隔符配对时使用同一套邻接规则，否则事件投影时已无法纠正错配。
pub(crate) fn inline_options() -> PulldownOptions {
    PulldownOptions::ENABLE_CJK_FRIENDLY_EMPHASIS
        | PulldownOptions::ENABLE_STRIKETHROUGH
        | PulldownOptions::ENABLE_TASKLISTS
}

/// 只转换分词器确认的行内标签。等配对成功再改写两个事件，未闭合或带属性的标签仍按原文展示。
/// 使用原有的 Markdown 样式栈，保留内部反引号、链接和同型嵌套，不解析或执行其他 HTML。
fn pair_inline_emphasis(events: &mut [PulldownEvent<'_>]) {
    let mut openings = Vec::new();
    let mut image_depth = 0;
    for index in 0..events.len() {
        let html = match &events[index] {
            PulldownEvent::Start(PulldownTag::Image { .. }) => {
                image_depth += 1;
                continue;
            }
            PulldownEvent::End(pulldown_cmark::TagEnd::Image) => {
                image_depth -= 1;
                continue;
            }
            PulldownEvent::InlineHtml(html) if image_depth == 0 => html.as_ref(),
            _ => continue,
        };
        let Some(inner) = html.strip_prefix('<').and_then(|s| s.strip_suffix('>')) else {
            continue;
        };
        let closing = inner.starts_with('/');
        let name = inner.trim_start_matches('/').trim_end();
        let tag = match name.split_ascii_whitespace().next() {
            Some(s) if s.eq_ignore_ascii_case("strong") => PulldownTag::Strong,
            Some(s) if s.eq_ignore_ascii_case("em") => PulldownTag::Emphasis,
            Some(s) if s.eq_ignore_ascii_case("del") => PulldownTag::Strikethrough,
            _ => continue,
        };
        if !closing {
            // 带属性的同名内层也占一个配对位置，不能让它的结束标签提前关闭外层。
            if !name.ends_with('/') {
                openings.push((index, tag.to_end(), !name.contains(char::is_whitespace)));
            }
        } else if let Some((start, end, plain)) = openings.pop() {
            if end != tag.to_end() {
                openings.clear();
            } else if plain {
                events[start] = PulldownEvent::Start(tag);
                events[index] = PulldownEvent::End(end);
            }
        }
    }
}

/// 使用 pulldown-cmark 将一段 markdown 文本解析为内联片段序列。
/// 这里只处理行内级元素（粗体、斜体、链接、删除线、代码、行内公式等），
/// 块级结构（表格、标题、列表等）由外层块解析器负责。
pub(crate) fn parse_inline_markdown_to_fragments(markdown_text: &str) -> Vec<ContentFragment> {
    if markdown_text.is_empty() {
        return Vec::new();
    }

    let mut fragments = Vec::new();
    // 不能在入栈时去重：内层结束后，外层相同样式仍应继续生效。
    let mut current_marks: Vec<Mark> = Vec::new();

    let options = inline_options() | PulldownOptions::ENABLE_MATH;

    // 在行内片段前放置不参与任何 CommonMark 语法的私有区哨兵 + 空格，
    // 防止行首的 `1. `、`- `、`> `、`# ` 等块级前缀在标题/表格单元/引用等行内解析中被吞掉。
    const INLINE_SENTINEL: &str = "\u{E000} ";
    let guarded_markdown = format!("{INLINE_SENTINEL}{markdown_text}");
    let mut sentinel_remaining = INLINE_SENTINEL;

    let mut parser = PulldownParser::new_ext(&guarded_markdown, options);
    // 普通正文直接消费迭代器，只有可能出现结束标签时才需要回看开标签。
    let mut paired = Vec::new();
    if markdown_text.contains("</") {
        paired.extend(parser.by_ref());
        pair_inline_emphasis(&mut paired);
    }
    let mut image: Option<(String, String, String, usize)> = None;

    for event in paired.into_iter().chain(parser) {
        // 图片标签内容是纯文本。先完整消费 Image，避免 alt 的文本/marks 泄漏到正文。
        if let Some((src, title, caption, depth)) = image.as_mut() {
            match event {
                PulldownEvent::Start(PulldownTag::Image { .. }) => *depth += 1,
                PulldownEvent::End(pulldown_cmark::TagEnd::Image) => {
                    if *depth > 0 {
                        *depth -= 1;
                    } else {
                        fragments.push(ContentFragment {
                            r#type: "image".to_string(), text: None, marks: current_marks.clone(),
                            attrs: Some(serde_json::json!({ "src": src, "title": title, "caption": caption })),
                        });
                        image = None;
                    }
                }
                PulldownEvent::Text(text) | PulldownEvent::Code(text) |
                PulldownEvent::InlineMath(text) | PulldownEvent::DisplayMath(text) |
                PulldownEvent::InlineHtml(text) => caption.push_str(&text),
                PulldownEvent::SoftBreak | PulldownEvent::HardBreak => caption.push('\n'),
                _ => {}
            }
            continue;
        }
        match event {
            PulldownEvent::Text(text_cow) => {
                let mut text = text_cow.into_string();
                if !sentinel_remaining.is_empty() {
                    if let Some(rest) = text.strip_prefix(sentinel_remaining) {
                        text = rest.to_string();
                        sentinel_remaining = "";
                    } else if sentinel_remaining.starts_with(&text) {
                        sentinel_remaining = &sentinel_remaining[text.len()..];
                        text.clear();
                    } else {
                        sentinel_remaining = "";
                    }
                }
                if !text.is_empty() {
                    fragments.push(ContentFragment {
                        r#type: "text".to_string(),
                        text: Some(text),
                        marks: project_active_marks(&current_marks),
                        attrs: None,
                    });
                }
            }
            PulldownEvent::Start(tag) => match tag {
                PulldownTag::Image { dest_url, title, .. } => {
                    image = Some((dest_url.into_string(), title.into_string(), String::new(), 0));
                }
                PulldownTag::Emphasis => current_marks.push(Mark {
                    r#type: "italic".to_string(),
                    attrs: None,
                }),
                PulldownTag::Strong => current_marks.push(Mark {
                    r#type: "bold".to_string(),
                    attrs: None,
                }),
                PulldownTag::Strikethrough => current_marks.push(Mark {
                    r#type: "strike".to_string(),
                    attrs: None,
                }),
                PulldownTag::Link {
                    dest_url, title, ..
                } => {
                    let mut attrs_map = HashMap::new();
                    attrs_map.insert(
                        "href".to_string(),
                        JsonValue::String(dest_url.into_string()),
                    );
                    if !title.is_empty() {
                        attrs_map
                            .insert("title".to_string(), JsonValue::String(title.into_string()));
                    }
                    current_marks.push(Mark {
                        r#type: "link".to_string(),
                        attrs: Some(JsonValue::Object(attrs_map.into_iter().collect())),
                    });
                }
                _ => {} // 其他块级 Tag 在块解析中处理
            },
            PulldownEvent::End(tag) => match tag {
                pulldown_cmark::TagEnd::Emphasis => {
                    if let Some(pos) = current_marks.iter().rposition(|m| m.r#type == "italic") {
                        current_marks.remove(pos);
                    }
                }
                pulldown_cmark::TagEnd::Strong => {
                    if let Some(pos) = current_marks.iter().rposition(|m| m.r#type == "bold") {
                        current_marks.remove(pos);
                    }
                }
                pulldown_cmark::TagEnd::Strikethrough => {
                    if let Some(pos) = current_marks.iter().rposition(|m| m.r#type == "strike") {
                        current_marks.remove(pos);
                    }
                }
                pulldown_cmark::TagEnd::Link => {
                    if let Some(pos) = current_marks.iter().rposition(|m| m.r#type == "link") {
                        current_marks.remove(pos);
                    }
                }
                _ => {}
            },
            PulldownEvent::Code(inline_code) => {
                // 行内代码内部不解析 Markdown 语法，但外层已打开的链接、粗体、斜体、删除线
                // 属于该代码片段的合法格式，必须保留，否则读回后丢失外层语义。
                let mut marks = project_active_marks(&current_marks);
                let code_mark = Mark {
                    r#type: "code".to_string(),
                    attrs: None,
                };
                if !marks.contains(&code_mark) {
                    marks.push(code_mark);
                }
                fragments.push(ContentFragment {
                    r#type: "text".to_string(), // 行内代码用 text + code mark 表示
                    text: Some(inline_code.into_string()),
                    marks,
                    attrs: None,
                });
            }

            // 处理 pulldown-cmark 0.13.0 新增的 Math / InlineHtml 事件
            PulldownEvent::InlineMath(text) => {
                let latex_source = text.into_string();
                if !latex_source.is_empty() {
                    let mut attrs_map = HashMap::new();
                    attrs_map.insert(
                        "latexSource".to_string(),
                        JsonValue::String(latex_source.clone()),
                    );
                    attrs_map.insert(
                        "id".to_string(),
                        JsonValue::String(generate_inline_element_id("inline-latex")),
                    );
                    let new_fragment = ContentFragment {
                        r#type: "inlineLatex".to_string(),
                        text: None,
                        // 公式也是行内内容；丢掉外层 marks 会在修订接受后静默改写用户格式。
                        marks: project_active_marks(&current_marks),
                        attrs: Some(JsonValue::Object(attrs_map.into_iter().collect())),
                    };
                    fragments.push(new_fragment);
                }
            }
            PulldownEvent::DisplayMath(text) => {
                // 这里属于块级公式，但在内联解析过程中仍然以 inlineLatex 形式返回，
                // 上层如果有需要可以特殊处理。
                let latex_source = text.into_string();
                if !latex_source.is_empty() {
                    let mut attrs_map = HashMap::new();
                    attrs_map.insert(
                        "latexSource".to_string(),
                        JsonValue::String(latex_source.clone()),
                    );
                    attrs_map.insert(
                        "id".to_string(),
                        JsonValue::String(generate_inline_element_id("display-math-in-inline")),
                    );
                    let new_fragment = ContentFragment {
                        r#type: "inlineLatex".to_string(),
                        text: None,
                        marks: project_active_marks(&current_marks),
                        attrs: Some(JsonValue::Object(attrs_map.into_iter().collect())),
                    };
                    fragments.push(new_fragment);
                }
            }
            PulldownEvent::InlineHtml(html_content) => {
                if !html_content.is_empty() {
                    let html_str = html_content.into_string();
                    // InlineHtml 已校验标签语法，只比较完整标签名，避免吞掉 <brand>、<br-card>。
                    let tag = html_str.split([' ', '\t', '\n', '\r', '/', '>']).next();
                    if tag.is_some_and(|name| name.eq_ignore_ascii_case("<br")) {
                        fragments.push(ContentFragment {
                            r#type: "hardBreak".to_string(),
                            text: None,
                            marks: project_active_marks(&current_marks),
                            attrs: None,
                        });
                    } else {
                        fragments.push(ContentFragment {
                            r#type: "text".to_string(), // 暂时按纯文本处理
                            text: Some(html_str),
                            marks: project_active_marks(&current_marks),
                            attrs: None,
                        });
                    }
                }
            }
            PulldownEvent::SoftBreak => {
                fragments.push(ContentFragment {
                    r#type: "text".to_string(),
                    text: Some(" ".to_string()),
                    marks: project_active_marks(&current_marks),
                    attrs: None,
                });
            }
            PulldownEvent::HardBreak => {
                fragments.push(ContentFragment {
                    r#type: "hardBreak".to_string(),
                    text: None,
                    marks: project_active_marks(&current_marks),
                    attrs: None,
                });
            }
            PulldownEvent::TaskListMarker(checked) => {
                fragments.push(ContentFragment {
                    r#type: "text".to_string(),
                    text: Some(if checked {
                        "[x] ".to_string()
                    } else {
                        "[ ] ".to_string()
                    }),
                    marks: project_active_marks(&current_marks),
                    attrs: None,
                });
            }
            PulldownEvent::Html(html_content) => {
                // 原始 HTML 暂时也按文本处理
                if !html_content.is_empty() {
                    fragments.push(ContentFragment {
                        r#type: "text".to_string(),
                        text: Some(html_content.into_string()),
                        marks: project_active_marks(&current_marks),
                        attrs: None,
                    });
                }
            }
            PulldownEvent::FootnoteReference(name) => {
                // 暂时渲染成 `[^name]` 文本，后续如需更丰富的脚注模型可以再扩展
                fragments.push(ContentFragment {
                    r#type: "text".to_string(),
                    text: Some(format!("[^{}]", name.into_string())),
                    marks: project_active_marks(&current_marks),
                    attrs: None,
                });
            }
            PulldownEvent::Rule => {
                // 水平线属于块级元素，这里不应该出现，如果出现就忽略。
            }
        }
    }

    // 过滤掉无意义的空片段，但保留 inlineLatex
    fragments.retain(|f| {
        f.r#type == "inlineLatex"
            || f.r#type == "image"
            || f.r#type == "hardBreak"
            || f.text.as_ref().map_or(false, |t| !t.is_empty())
            || (!f.marks.is_empty() && f.text.as_ref().is_some())
    });

    fragments
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_complete_br_tag_breaks_the_line() {
        for tag in ["<br>", "<BR/>", "<br />", "<Br class='gap'>"] {
            let fragments = parse_inline_markdown_to_fragments(&format!("a{tag}b"));
            assert_eq!(fragments[1].r#type, "hardBreak", "{tag}");
        }
        for source in ["a<brand>b", "a<br-card>b", "a<Br2>b", "a</br>b"] {
            let fragments = parse_inline_markdown_to_fragments(source);
            assert_eq!(fragments.iter().filter_map(|f| f.text.as_deref()).collect::<String>(), source);
        }
    }

    #[test]
    fn paired_emphasis_preserves_code_and_stops_at_the_matching_tag() {
        let fragments = parse_inline_markdown_to_fragments(
            "a<strong><em>`b`</em><del>c:</del></strong>d",
        );
        assert_eq!(fragments.len(), 4);
        assert!(fragments[0].marks.is_empty());
        assert!(fragments[3].marks.is_empty());
        for (index, expected) in [(1, vec!["bold", "italic", "code"]), (2, vec!["bold", "strike"])] {
            let marks: Vec<_> = fragments[index].marks.iter().map(|m| m.r#type.as_str()).collect();
            assert_eq!(marks, expected);
        }
    }

    #[test]
    fn unpaired_attributed_or_crossed_tags_remain_literal() {
        for source in [
            "a<strong>text", "a</strong>b", "a<em title='x'>b</em>",
            "a<del-item>word</del>", "a<strong><em>b</strong></em>c",
        ] {
            let fragments = parse_inline_markdown_to_fragments(source);
            assert!(fragments.iter().all(|f| f.marks.is_empty()), "{source}");
            assert_eq!(fragments.iter().filter_map(|f| f.text.as_deref()).collect::<String>(), source);
        }
    }

    #[test]
    fn math_preserves_surrounding_marks_without_leaking_them_to_following_text() {
        for (markdown, expected) in [
            ("**公式 $E = mc^2$ 成立** tail", vec!["bold"]),
            ("***公式 $E = mc^2$ 成立*** tail", vec!["italic", "bold"]),
            ("~~公式 $E = mc^2$ 成立~~ tail", vec!["strike"]),
            ("****$E = mc^2$**** tail", vec!["bold"]),
        ] {
            let fragments = parse_inline_markdown_to_fragments(markdown);
            let formula = fragments.iter().find(|f| f.r#type == "inlineLatex").unwrap();
            assert_eq!(formula.marks.iter().map(|m| m.r#type.as_str()).collect::<Vec<_>>(), expected, "{markdown}");
            assert!(fragments.last().unwrap().marks.is_empty(), "{markdown}");
        }
    }

    #[test]
    fn nested_marks_preserve_outer_scope_until_its_own_end() {
        for (markdown, mark_type) in [
            ("**a **b** c** tail", "bold"),
            ("*a *b* c* tail", "italic"),
            ("~~a ~~b~~ c~~ tail", "strike"),
        ] {
            let fragments = parse_inline_markdown_to_fragments(markdown);
            assert_eq!(
                fragments
                    .iter()
                    .map(|f| f.text.as_deref())
                    .collect::<Vec<_>>(),
                vec![Some("a "), Some("b"), Some(" c"), Some(" tail")],
                "{markdown}"
            );
            let mark = Mark {
                r#type: mark_type.to_string(),
                attrs: None,
            };
            for fragment in &fragments[..3] {
                assert_eq!(fragment.marks, vec![mark.clone()], "{markdown}");
            }
            assert!(fragments[3].marks.is_empty(), "{markdown}");
        }
    }

    #[test]
    fn nested_marks_are_projected_on_breaks_and_inline_html() {
        for (markdown, expected_content) in [
            (
                "****a\nb****",
                vec![
                    ("text", Some("a")),
                    ("text", Some(" ")),
                    ("text", Some("b")),
                ],
            ),
            (
                "****a  \nb****",
                vec![
                    ("text", Some("a")),
                    ("hardBreak", None),
                    ("text", Some("b")),
                ],
            ),
            (
                "****a<br>b****",
                vec![
                    ("text", Some("a")),
                    ("hardBreak", None),
                    ("text", Some("b")),
                ],
            ),
            (
                "****a<span>b</span>c****",
                vec![
                    ("text", Some("a")),
                    ("text", Some("<span>")),
                    ("text", Some("b")),
                    ("text", Some("</span>")),
                    ("text", Some("c")),
                ],
            ),
        ] {
            let fragments = parse_inline_markdown_to_fragments(markdown);
            assert_eq!(
                fragments
                    .iter()
                    .map(|f| (f.r#type.as_str(), f.text.as_deref()))
                    .collect::<Vec<_>>(),
                expected_content,
                "{markdown}"
            );
            for fragment in fragments {
                assert_eq!(
                    fragment.marks,
                    vec![Mark {
                        r#type: "bold".to_string(),
                        attrs: None
                    }],
                    "{markdown}"
                );
            }
        }
    }

    #[test]
    fn inline_parser_preserves_leading_block_like_prefixes_inside_headings_and_cells() {
        for markdown in [
            "1. 核心结论与关键发现",
            "2) 第二条编号",
            "- 破折号文本",
            "> 引用前缀",
            "# 井号前缀",
            "---",
            "   1. 带缩进的编号",
        ] {
            let fragments = parse_inline_markdown_to_fragments(markdown);
            let combined: String = fragments
                .iter()
                .filter_map(|f| f.text.as_deref())
                .collect();
            assert_eq!(combined, markdown, "{markdown}");
        }

        let formatted = parse_inline_markdown_to_fragments("1. **加粗**与`代码`");
        assert_eq!(
            formatted.iter().filter_map(|f| f.text.as_deref()).collect::<Vec<_>>(),
            vec!["1. ", "加粗", "与", "代码"]
        );
        assert_eq!(formatted[1].marks[0].r#type, "bold");
        assert_eq!(formatted[3].marks[0].r#type, "code");
    }

    #[test]
    fn inline_code_preserves_outer_link_and_emphasis_marks() {
        for (markdown, expected_types) in [
            ("[`foo`](https://example.com)", vec!["link", "code"]),
            ("**`foo`**", vec!["bold", "code"]),
            ("*`foo`*", vec!["italic", "code"]),
            ("~~`foo`~~", vec!["strike", "code"]),
            ("[**`foo`**](https://example.com)", vec!["link", "bold", "code"]),
            ("**[`foo`](https://example.com)**", vec!["bold", "link", "code"]),
            (
                "[***~~`foo`~~***](https://example.com \"示例\")",
                vec!["link", "italic", "bold", "strike", "code"],
            ),
        ] {
            let fragments = parse_inline_markdown_to_fragments(markdown);
            assert_eq!(fragments.len(), 1, "{markdown}");
            assert_eq!(fragments[0].text.as_deref(), Some("foo"), "{markdown}");
            assert_eq!(
                fragments[0]
                    .marks
                    .iter()
                    .map(|m| m.r#type.as_str())
                    .collect::<Vec<_>>(),
                expected_types,
                "{markdown}"
            );
        }

        let linked = parse_inline_markdown_to_fragments("[`foo`](https://example.com \"docs\") tail");
        assert_eq!(linked.len(), 2);
        assert_eq!(linked[0].marks[0].r#type, "link");
        assert_eq!(
            linked[0].marks[0].attrs,
            Some(serde_json::json!({ "href": "https://example.com", "title": "docs" }))
        );
        assert_eq!(linked[0].marks[1].r#type, "code");
        assert_eq!(linked[1].text.as_deref(), Some(" tail"));
        assert!(linked[1].marks.is_empty());

        let embedded = parse_inline_markdown_to_fragments("**a`x`b** tail");
        assert_eq!(
            embedded.iter().map(|f| f.text.as_deref()).collect::<Vec<_>>(),
            vec![Some("a"), Some("x"), Some("b"), Some(" tail")]
        );
        assert_eq!(
            embedded[1]
                .marks
                .iter()
                .map(|m| m.r#type.as_str())
                .collect::<Vec<_>>(),
            vec!["bold", "code"]
        );
        assert!(embedded[3].marks.is_empty());
    }
}
