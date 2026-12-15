use crate::{
    fenced_code::CodeFence,
    model::{BlockEvent, BlockType},
    streaming::StreamingParserCore,
};

fn parse(chunks: &[&str]) -> Vec<BlockEvent> {
    let mut parser = StreamingParserCore::new();
    let mut events = Vec::new();
    for chunk in chunks {
        events.extend(parser.process_chunk(chunk));
    }
    events.extend(parser.finalize_parsing());
    events
}

fn assert_same_events(actual: &[BlockEvent], expected: &[BlockEvent]) {
    assert_eq!(
        serde_json::to_value(actual).unwrap(),
        serde_json::to_value(expected).unwrap()
    );
}

#[test]
fn fenced_payload_survives_every_two_chunk_split_and_character_stream() {
    let cases = [
        (
            "Before\n````text\nBEGIN\n```\n# literal\n```\nEND\n`````\nAfter",
            "BEGIN\n```\n# literal\n```\nEND",
        ),
        (
            "Before\n~~~text\n```\n<!-- literal -->\n[@ABC234]\n~~~ \t\nAfter",
            "```\n<!-- literal -->\n[@ABC234]",
        ),
        (
            "Before\n\n~~~text\n\n```\n<!-- literal -->\n[@ABC234]\n\n~~~\n\nAfter",
            "\n```\n<!-- literal -->\n[@ABC234]\n",
        ),
        ("Before\n```\njson\n  { }  \n```\nAfter", "json\n  { }  "),
        (
            "Before\n   ```text\n\n     中文 \t\n  x\n\tlast\n \n  ```\nAfter",
            "\n  中文 \t\nx\n last\n",
        ),
        ("Before\n```text\r\n  x \t\r\n\r\n```\r\nAfter", "  x \t\n"),
        (
            "Before\n````text\n```\n~~~\n```` suffix\n    ````\n``` `\n````\nAfter",
            "```\n~~~\n```` suffix\n    ````\n``` `",
        ),
    ];
    for (markdown, content) in cases {
        let expected = parse(&[markdown]);
        assert_eq!(expected.len(), 3, "{markdown}");
        assert_eq!(expected[1].block_type, BlockType::CodeBlock);
        assert_eq!(expected[1].raw_content_fallback.as_deref(), Some(content));
        assert_eq!(expected[2].raw_content_fallback.as_deref(), Some("After"));
        for (offset, _) in markdown.char_indices() {
            assert_same_events(
                &parse(&[&markdown[..offset], &markdown[offset..]]),
                &expected,
            );
        }
        let chunks: Vec<&str> = markdown
            .char_indices()
            .map(|(offset, ch)| &markdown[offset..offset + ch.len_utf8()])
            .collect();
        assert_same_events(&parse(&chunks), &expected);
    }
}

#[test]
fn empty_whitespace_and_unclosed_fences_are_real_blocks() {
    for (markdown, content) in [
        ("```\n```", ""),
        ("```", ""),
        ("~~~text\n", ""),
        ("```\n \t\n\n```", " \t\n"),
        ("```\npython", "python"),
        ("```\n  last \t", "  last \t"),
        ("```\n\n  last \t\n\n", "\n  last \t\n"),
    ] {
        let expected = parse(&[markdown]);
        assert_eq!(expected.len(), 1, "{markdown}");
        assert_eq!(expected[0].block_type, BlockType::CodeBlock);
        assert_eq!(expected[0].raw_content_fallback.as_deref(), Some(content));
        for (offset, _) in markdown.char_indices() {
            assert_same_events(
                &parse(&[&markdown[..offset], &markdown[offset..]]),
                &expected,
            );
        }
        assert_same_events(
            &crate::legacy_parse_lines_to_block_events(markdown),
            &expected,
        );
    }
}

#[test]
fn opener_and_closer_follow_marker_indent_and_info_rules() {
    for line in ["``", "~~", "    ```", "\t~~~", "```bad`info", "``` ``"] {
        assert!(CodeFence::open(line).is_none(), "{line}");
    }
    let fence = CodeFence::open("   ```` rust metadata").unwrap();
    for line in [
        "```",
        "~~~~",
        "````suffix",
        "    ````",
        "\t````",
        "````\u{a0}",
    ] {
        assert!(!fence.closes(line), "{line}");
    }
    for line in ["````", "  ````` \t", "``````"] {
        assert!(fence.closes(line), "{line}");
    }
    let events = parse(&["~~~ lang`name metadata\npayload\n~~~"]);
    assert_eq!(events[0].language.as_deref(), Some("lang`name"));
    let events = parse(&["``` rust metadata\npayload\n```"]);
    assert_eq!(events[0].language.as_deref(), Some("rust"));
}

#[test]
fn fences_do_not_steal_content_owned_by_other_blocks() {
    let events = parse(&["<!-- note\n```\n-->\n\n~~~\nx\n~~~"]);
    assert_eq!(events[0].block_type, BlockType::HtmlComment);
    assert_eq!(events[1].raw_content_fallback.as_deref(), Some("x"));
    let events = parse(&["$$\n```\n$$\n\n~~~\nx\n~~~"]);
    assert_eq!(events[0].block_type, BlockType::LatexBlock);
    assert_eq!(events[1].raw_content_fallback.as_deref(), Some("x"));
    let events = parse(&["| a | b |\n| --- | --- |\n| c | d |\n\n~~~\nx\n~~~"]);
    assert_eq!(events[0].block_type, BlockType::TableBlock);
    assert_eq!(events[1].raw_content_fallback.as_deref(), Some("x"));
}

#[test]
fn nested_list_and_task_fenced_code_preserves_indent_blanks_and_streaming_boundaries() {
    let cases = [
        (
            "1. 外\n   - 内\n     ```ts\n     const a = {\n       b,\n     };\n     ```",
            vec![BlockType::ListItemBlock, BlockType::ListItemBlock, BlockType::CodeBlock],
            2usize,
            Some("ts"),
            "const a = {\n  b,\n};",
        ),
        (
            "1. 外\n   - 内\n     - [x] 任务\n       ~~~js\n       function f() {\n\n         return 1;\n       }\n       ~~~",
            vec![
                BlockType::ListItemBlock,
                BlockType::ListItemBlock,
                BlockType::ListItemBlock,
                BlockType::CodeBlock,
            ],
            3usize,
            Some("js"),
            "function f() {\n\n  return 1;\n}",
        ),
        (
            "1.  一层\n    *   二层\n        *   三层\n            *   四层\n                ```rust\n                fn main() {\n                  println!(\"ok\");\n                }\n                ```",
            vec![
                BlockType::ListItemBlock,
                BlockType::ListItemBlock,
                BlockType::ListItemBlock,
                BlockType::ListItemBlock,
                BlockType::CodeBlock,
            ],
            4usize,
            Some("rust"),
            "fn main() {\n  println!(\"ok\");\n}",
        ),
        (
            "1. 步骤\n\n    ```python\n    import x\n    \n    # comment\n    ```",
            vec![BlockType::ListItemBlock, BlockType::CodeBlock],
            1usize,
            Some("python"),
            "import x\n\n# comment",
        ),
        (
            " * 外层\n\n\t```javascript\n\t// comment\n\t\tindented()\n\t```",
            vec![BlockType::ListItemBlock, BlockType::CodeBlock],
            1usize,
            Some("javascript"),
            "// comment\n\tindented()",
        ),
        (
            "1. 外\n   - ```ts\n     const x = 1;\n       const y = 2;\n     ```",
            vec![BlockType::ListItemBlock, BlockType::CodeBlock],
            1usize,
            Some("ts"),
            "const x = 1;\n  const y = 2;",
        ),
    ];

    for (markdown, expected_types, code_index, expected_lang, expected_code) in cases {
        let expected = parse(&[markdown]);
        let types: Vec<_> = expected.iter().map(|e| e.block_type.clone()).collect();
        assert_eq!(types, expected_types, "{markdown}");
        assert_eq!(expected[code_index].language.as_deref(), expected_lang, "{markdown}");
        assert_eq!(
            expected[code_index].raw_content_fallback.as_deref(),
            Some(expected_code),
            "{markdown}"
        );
        assert_same_events(&crate::legacy_parse_lines_to_block_events(markdown), &expected);
        for (offset, _) in markdown.char_indices() {
            assert_same_events(
                &parse(&[&markdown[..offset], &markdown[offset..]]),
                &expected,
            );
        }
        let chunks: Vec<&str> = markdown
            .char_indices()
            .map(|(offset, ch)| &markdown[offset..offset + ch.len_utf8()])
            .collect();
        assert_same_events(&parse(&chunks), &expected);
    }
}

#[test]
fn blockquote_and_quote_list_nested_fenced_code_survives_all_splits() {
    let cases = [
        (
            "> 前文\n> ```ts\n> const a = {\n>   b,\n> };\n> ```\n> 后文",
            vec![BlockType::QuoteBlock, BlockType::CodeBlock, BlockType::QuoteBlock],
            1usize,
            Some("ts"),
            "const a = {\n  b,\n};",
        ),
        (
            "> > ```ts\n> > const a = 1;\n> >\n> >   const b = 2;\n> > ```",
            vec![BlockType::CodeBlock],
            0usize,
            Some("ts"),
            "const a = 1;\n\n  const b = 2;",
        ),
        (
            "> 1. 外\n>    - 内\n>\n>      ```ts\n>      const a = 1;\n>\n>        const b = 2;\n>      ```",
            vec![BlockType::QuoteBlock, BlockType::QuoteBlock, BlockType::CodeBlock],
            2usize,
            Some("ts"),
            "const a = 1;\n\n  const b = 2;",
        ),
        (
            "- 项\n  > ```ts\n  > const a = 1;\n  >   const b = 2;\n  > ```\n- 项二",
            vec![BlockType::ListItemBlock, BlockType::CodeBlock, BlockType::ListItemBlock],
            1usize,
            Some("ts"),
            "const a = 1;\n  const b = 2;",
        ),
    ];

    for (markdown, expected_types, code_index, expected_lang, expected_code) in cases {
        let expected = parse(&[markdown]);
        let types: Vec<_> = expected.iter().map(|e| e.block_type.clone()).collect();
        assert_eq!(types, expected_types, "{markdown}");
        assert_eq!(expected[code_index].language.as_deref(), expected_lang, "{markdown}");
        assert_eq!(
            expected[code_index].raw_content_fallback.as_deref(),
            Some(expected_code),
            "{markdown}"
        );
        for (offset, _) in markdown.char_indices() {
            assert_same_events(
                &parse(&[&markdown[..offset], &markdown[offset..]]),
                &expected,
            );
        }
    }
}

#[test]
fn middle_of_list_code_block_preserves_subsequent_list_levels_and_numbers() {
    let markdown = "1. 外\n   - 中\n     1. 内一\n        ```ts\n        const x = 1;\n        ```\n     2. 内二\n   - 中二\n2. 外二";
    let events = parse(&[markdown]);
    assert_eq!(
        events.iter().map(|e| e.block_type.clone()).collect::<Vec<_>>(),
        vec![
            BlockType::ListItemBlock,
            BlockType::ListItemBlock,
            BlockType::ListItemBlock,
            BlockType::CodeBlock,
            BlockType::ListItemBlock,
            BlockType::ListItemBlock,
            BlockType::ListItemBlock,
        ]
    );
    assert_eq!(events[3].raw_content_fallback.as_deref(), Some("const x = 1;"));
    assert_eq!(events[4].list_level, Some(2));
    assert_eq!(events[4].attrs.as_ref().unwrap()["start"], 2);
    assert_eq!(events[5].list_level, Some(1));
    assert_eq!(events[6].list_level, Some(0));
    assert_eq!(events[6].attrs.as_ref().unwrap()["start"], 2);

    // 平铺写出形态中，`    2. 内二` 紧跟顶层代码块，读回仍必须是 2 级列表项而不是缩进代码。
    let flat = "1. 外\n  - 中\n    1. 内一\n\n```ts\nconst x = 1;\n```\n\n    2. 内二\n  - 中二\n2. 外二";
    let flat_events = parse(&[flat]);
    assert_eq!(flat_events[4].block_type, BlockType::ListItemBlock);
    assert_eq!(flat_events[4].list_level, Some(2));
    assert_eq!(flat_events[4].attrs.as_ref().unwrap()["start"], 2);
    assert_eq!(flat_events[6].list_level, Some(0));
    assert_eq!(flat_events[6].attrs.as_ref().unwrap()["start"], 2);
}

#[test]
fn unclosed_container_fences_close_when_leaving_container_or_at_eof() {
    let eof_case = "1. 外\n   - 内\n     ```ts\n     const a = 1;\n       const b = 2;";
    let expected = parse(&[eof_case]);
    assert_eq!(expected.len(), 3);
    assert_eq!(expected[2].block_type, BlockType::CodeBlock);
    assert_eq!(
        expected[2].raw_content_fallback.as_deref(),
        Some("const a = 1;\n  const b = 2;")
    );
    for (offset, _) in eof_case.char_indices() {
        assert_same_events(&parse(&[&eof_case[..offset], &eof_case[offset..]]), &expected);
    }

    let exited_list = "1. 外\n   - 内\n     ```ts\n     const a = 1;\n2. 外二";
    let expected_exited = parse(&[exited_list]);
    assert_eq!(
        expected_exited.iter().map(|e| e.block_type.clone()).collect::<Vec<_>>(),
        vec![
            BlockType::ListItemBlock,
            BlockType::ListItemBlock,
            BlockType::CodeBlock,
            BlockType::ListItemBlock,
        ]
    );
    assert_eq!(expected_exited[2].raw_content_fallback.as_deref(), Some("const a = 1;"));
    assert_eq!(expected_exited[3].attrs.as_ref().unwrap()["start"], 2);
    for (offset, _) in exited_list.char_indices() {
        assert_same_events(
            &parse(&[&exited_list[..offset], &exited_list[offset..]]),
            &expected_exited,
        );
    }

    let exited_quote = "> ```ts\n> const a = 1;\n\n正文";
    let expected_quote = parse(&[exited_quote]);
    assert_eq!(
        expected_quote.iter().map(|e| e.block_type.clone()).collect::<Vec<_>>(),
        vec![BlockType::CodeBlock, BlockType::BaseBlock]
    );
    assert_eq!(expected_quote[0].raw_content_fallback.as_deref(), Some("const a = 1;"));
    assert_eq!(expected_quote[1].raw_content_fallback.as_deref(), Some("正文"));
}

#[test]
fn indented_code_blocks_follow_commonmark_without_hijacking_paragraphs_or_cjk_prose() {
    let indented = "    const x = 1;\n      const y = 2;\n\n    # literal\n    ----\n    sprintf(\"%2$s %3$s\")";
    let expected = parse(&[indented]);
    assert_eq!(expected.len(), 1);
    assert_eq!(expected[0].block_type, BlockType::CodeBlock);
    assert_eq!(expected[0].language, None);
    assert_eq!(
        expected[0].raw_content_fallback.as_deref(),
        Some("const x = 1;\n  const y = 2;\n\n# literal\n----\nsprintf(\"%2$s %3$s\")")
    );
    for (offset, _) in indented.char_indices() {
        assert_same_events(&parse(&[&indented[..offset], &indented[offset..]]), &expected);
    }

    // 列表项空行后相对缩进 >= 4 列且首行非 CJK 时是缩进代码块；0-3 列或中文续段仍是普通续段且不留多余空格。
    let list_indented = "- 项\n\n        import x\n          from y\n\n1. 一\n\n    说明文字（四格）\n\n- a\n\n      六格缩进的续段";
    let events = parse(&[list_indented]);
    assert_eq!(
        events.iter().map(|e| e.block_type.clone()).collect::<Vec<_>>(),
        vec![
            BlockType::ListItemBlock,
            BlockType::CodeBlock,
            BlockType::ListItemBlock,
            BlockType::BaseBlock,
            BlockType::ListItemBlock,
            BlockType::BaseBlock,
        ]
    );
    assert_eq!(events[1].raw_content_fallback.as_deref(), Some("  import x\n    from y"));
    assert_eq!(events[3].raw_content_fallback.as_deref(), Some("说明文字（四格）"));
    assert_eq!(events[5].raw_content_fallback.as_deref(), Some("六格缩进的续段"));

    // 四格缩进块首行以中日韩文字或全角标点开头时按普通段落读并保留行首空白；
    // 顶层 1-3 格前导空白与全角空格同样原样保留，且缩进不能中断前一段落。
    let prose = "普通段落\n    续行不是代码\n\n    中文四格缩进的一段话，其实是散文。\n\n    “中文引号开头”\n\n  两个空格开头\n\n\u{3000}\u{3000}中文全角首行缩进。\n\n> 引用\n\n    四格";
    let prose_events = parse(&[prose]);
    assert_eq!(
        prose_events.iter().map(|e| e.block_type.clone()).collect::<Vec<_>>(),
        vec![
            BlockType::BaseBlock,
            BlockType::BaseBlock,
            BlockType::BaseBlock,
            BlockType::BaseBlock,
            BlockType::BaseBlock,
            BlockType::QuoteBlock,
            BlockType::BaseBlock,
        ]
    );
    assert_eq!(
        prose_events[1].raw_content_fallback.as_deref(),
        Some("    中文四格缩进的一段话，其实是散文。")
    );
    assert_eq!(
        prose_events[2].raw_content_fallback.as_deref(),
        Some("    “中文引号开头”")
    );
    assert_eq!(
        prose_events[3].raw_content_fallback.as_deref(),
        Some("  两个空格开头")
    );
    assert_eq!(
        prose_events[4].raw_content_fallback.as_deref(),
        Some("\u{3000}\u{3000}中文全角首行缩进。")
    );
    assert_eq!(prose_events[6].raw_content_fallback.as_deref(), Some("    四格"));

    // 全角空格不是 CommonMark 块级前导空白，后面的 `#`/`---`/`\[`/`$$` 不应触发块级语法。
    let fullwidth_prefixes = "\u{3000}\u{3000}### 非标题\n\n\u{3000}\u{3000}---\n\n\u{3000}\u{3000}\\[1\\]\n\n\u{3000}\u{3000}$$ 非公式";
    let fw_events = parse(&[fullwidth_prefixes]);
    assert_eq!(
        fw_events.iter().map(|e| e.block_type.clone()).collect::<Vec<_>>(),
        vec![
            BlockType::BaseBlock,
            BlockType::BaseBlock,
            BlockType::BaseBlock,
            BlockType::BaseBlock,
        ]
    );
}

#[test]
fn protected_leading_whitespace_entities_decode_across_all_chunk_splits() {
    let cases = [
        ("&#x20;   四个半角空格开头的段落", "    四个半角空格开头的段落"),
        ("&#x20; 两个空格开头", "  两个空格开头"),
        ("&#x09;Tab 开头的段落", "\tTab 开头的段落"),
        ("&#x20;   # 看着像标题", "    # 看着像标题"),
        ("&#x20;   - 像列表", "    - 像列表"),
        ("&#x20;   code_like()", "    code_like()"),
    ];
    for (markdown, expected_text) in cases {
        let expected = parse(&[markdown]);
        assert_eq!(expected.len(), 1, "{markdown}");
        assert_eq!(expected[0].block_type, BlockType::BaseBlock, "{markdown}");
        let decoded: String = expected[0]
            .structured_content
            .as_ref()
            .expect("structured content")
            .iter()
            .filter_map(|f| f.text.as_deref())
            .collect();
        assert_eq!(decoded, expected_text, "{markdown}");
        // 切在 `&#x20;` / `&#x09;` 任意字符中间，流式结果必须与整篇一致。
        for (offset, _) in markdown.char_indices() {
            assert_same_events(&parse(&[&markdown[..offset], &markdown[offset..]]), &expected);
        }
    }
}

#[test]
fn nested_blockquotes_preserve_inner_markers_and_nested_code_blocks() {
    let nested_quote = "> 外层\n> > 内层引用\n> 外层二\n\n>> 两层\n\n> > > 三层\n\n> > ```ts\n> > const a = 1;\n> >   const b = 2;\n> > ```\n> > 后续内层";
    let expected = parse(&[nested_quote]);
    assert_eq!(
        expected.iter().map(|e| e.block_type.clone()).collect::<Vec<_>>(),
        vec![
            BlockType::QuoteBlock,
            BlockType::QuoteBlock,
            BlockType::QuoteBlock,
            BlockType::QuoteBlock,
            BlockType::QuoteBlock,
            BlockType::CodeBlock,
            BlockType::QuoteBlock,
        ]
    );
    assert_eq!(expected[0].raw_content_fallback.as_deref(), Some("外层"));
    assert_eq!(expected[1].raw_content_fallback.as_deref(), Some("> 内层引用"));
    assert_eq!(expected[2].raw_content_fallback.as_deref(), Some("外层二"));
    assert_eq!(expected[3].raw_content_fallback.as_deref(), Some("> 两层"));
    assert_eq!(expected[4].raw_content_fallback.as_deref(), Some("> > 三层"));
    assert_eq!(expected[5].language.as_deref(), Some("ts"));
    assert_eq!(
        expected[5].raw_content_fallback.as_deref(),
        Some("const a = 1;\n  const b = 2;")
    );
    assert_eq!(expected[6].raw_content_fallback.as_deref(), Some("> 后续内层"));

    for (offset, _) in nested_quote.char_indices() {
        assert_same_events(
            &parse(&[&nested_quote[..offset], &nested_quote[offset..]]),
            &expected,
        );
    }
}

#[test]
fn list_item_raw_fallback_trims_trailing_whitespace_and_scales_linearly() {
    let trailing = "- **打开文件**  \n1. 第二项\t \n";
    let events = parse(&[trailing]);
    assert_eq!(events.len(), 2);
    assert_eq!(events[0].raw_content_fallback.as_deref(), Some("**打开文件**"));
    assert_eq!(events[1].raw_content_fallback.as_deref(), Some("第二项"));

    // 验证大量列表项在整篇与小片流式下的间距判定和结果一致。
    let mut big = String::new();
    for idx in 0..2000 {
        big.push_str(&format!("- item {idx}\n"));
        if idx % 100 == 99 {
            big.push('\n');
        }
    }
    let whole = parse(&[&big]);
    assert_eq!(whole.len(), 2000);
    assert_eq!(
        whole[1].attrs.as_ref().unwrap()["separatorBefore"].as_str(),
        Some("tight")
    );
    assert_eq!(
        whole[100].attrs.as_ref().unwrap()["separatorBefore"].as_str(),
        Some("loose")
    );
    let mut chunked_core = StreamingParserCore::new();
    let mut chunked = Vec::new();
    let mut pos = 0;
    while pos < big.len() {
        let mut next = (pos + 40).min(big.len());
        while !big.is_char_boundary(next) {
            next += 1;
        }
        chunked.extend(chunked_core.process_chunk(&big[pos..next]));
        pos = next;
    }
    chunked.extend(chunked_core.finalize_parsing());
    assert_same_events(&chunked, &whole);
}
