use serde::{Deserialize, Serialize};
use serde_json::Value as JsonValue;

use crate::inline::parse_inline_markdown_to_fragments;
use crate::model::{BlockEvent, BlockType, ContentFragment};

/// 列对齐方式，直接对应 Markdown 表格对齐语法。
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "lowercase")]
pub(crate) enum TableAlignment {
    Left,
    Center,
    Right,
    Default,
}

impl Default for TableAlignment {
    fn default() -> Self {
        TableAlignment::Default
    }
}

/// 单元格模型：目前仅包含内容片段，后续如果需要可扩展 colspan/rowspan 等。
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub(crate) struct TableCellModel {
    pub content: Vec<ContentFragment>,
}

/// 行模型：一行由若干单元格组成。
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub(crate) struct TableRowModel {
    pub cells: Vec<TableCellModel>,
}

/// 整张表格的结构化模型。
/// 该模型将会被序列化到 BlockEvent.attrs 中，供前端渲染层使用。
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub(crate) struct TableModel {
    /// 是否包含表头行（当前 pipe table 解析总是 true）
    pub with_header_row: bool,
    /// 每一列的对齐方式
    pub alignments: Vec<TableAlignment>,
    /// 表头行的每个单元格（如果 with_header_row 为 true）
    pub header: Vec<TableCellModel>,
    /// 数据行
    pub rows: Vec<TableRowModel>,
}

/// 从 Markdown pipe table 文本解析出表格 BlockEvent。
/// 注意：此函数假设传入的 markdown 字符串仅包含一整张表格的文本内容（不含前后其他块）。
pub(crate) fn parse_table_markdown_to_model(markdown: &str) -> Option<BlockEvent> {
    let table_model = build_table_model(markdown)?;
    let attrs_value: JsonValue = match serde_json::to_value(&table_model) {
        Ok(v) => v,
        Err(_) => return None,
    };

    Some(BlockEvent {
        block_type: BlockType::TableBlock,
        // 表格本身的内容全部在 attrs 中描述，这里不再重复 structured_content
        structured_content: None,
        raw_content_fallback: Some(markdown.trim_end().to_string()),
        language: None,
        level: None,
        list_type: None,
        list_level: None,
        attrs: Some(attrs_value),
    })
}

/// 实际的表格解析实现，返回内部 TableModel。
fn build_table_model(markdown: &str) -> Option<TableModel> {
    let mut lines: Vec<&str> = markdown.lines().collect();

    // 去掉头尾空行，避免噪声
    while matches!(lines.first(), Some(l) if l.trim().is_empty()) {
        lines.remove(0);
    }
    while matches!(lines.last(), Some(l) if l.trim().is_empty()) {
        lines.pop();
    }

    if lines.len() < 2 {
        // 至少需要 header + 对齐行
        return None;
    }

    let header_line = lines[0];
    let align_line = lines[1];
    let body_lines = &lines[2..];

    let header_cells = split_pipe_line(header_line);
    let align_cells = split_pipe_line(align_line);

    if header_cells.is_empty() || align_cells.is_empty() {
        return None;
    }

    // 根据对齐行解析每一列的对齐方式
    let max_cols = std::cmp::max(header_cells.len(), align_cells.len());
    let mut alignments = Vec::with_capacity(max_cols);
    for i in 0..max_cols {
        let spec = align_cells.get(i).map(|s| s.as_str()).unwrap_or("");
        alignments.push(parse_alignment_spec(spec));
    }

    // 构造表头 cells
    let mut header = Vec::with_capacity(max_cols);
    for i in 0..max_cols {
        let cell_text = header_cells.get(i).cloned().unwrap_or_default();
        let fragments = parse_inline_markdown_to_fragments(&cell_text);
        header.push(TableCellModel { content: fragments });
    }

    // 构造数据行
    let mut rows: Vec<TableRowModel> = Vec::new();
    for &line in body_lines {
        if line.trim().is_empty() {
            continue;
        }
        let cells = split_pipe_line(line);
        if cells.is_empty() {
            continue;
        }
        let mut row_cells = Vec::with_capacity(max_cols);
        for i in 0..max_cols {
            let cell_text = cells.get(i).cloned().unwrap_or_default();
            let fragments = parse_inline_markdown_to_fragments(&cell_text);
            row_cells.push(TableCellModel { content: fragments });
        }
        rows.push(TableRowModel { cells: row_cells });
    }

    Some(TableModel {
        with_header_row: true,
        alignments,
        header,
        rows,
    })
}

/// 将一条 pipe table 行拆分为若干单元格文本，做适度空白修剪。
///
/// 按 GFM 表格规则先按未转义 `|` 切分，再把单元格文本交给行内解析：
/// - `\|` 表示单元格内容里的字面 `|`（行内代码里也同样先还原）；
/// - 其余反斜杠转义保持原样留给行内解析；
/// - 只有行首/行尾是未转义 `|` 时才去掉外围边框，行尾 `\|` 不能被误删。
pub(crate) fn split_pipe_line(line: &str) -> Vec<String> {
    let trimmed = line.trim();
    if trimmed.is_empty() {
        return Vec::new();
    }

    let mut raw_cells: Vec<String> = Vec::new();
    let mut current = String::new();
    let mut chars = trimmed.chars().peekable();

    while let Some(ch) = chars.next() {
        if ch == '\\' && chars.peek() == Some(&'|') {
            chars.next();
            current.push('|');
        } else if ch == '|' {
            raw_cells.push(current);
            current = String::new();
        } else {
            current.push(ch);
        }
    }
    raw_cells.push(current);

    if raw_cells.first().is_some_and(|cell| cell.is_empty()) {
        raw_cells.remove(0);
    }
    if raw_cells.last().is_some_and(|cell| cell.is_empty()) {
        raw_cells.pop();
    }

    raw_cells
        .into_iter()
        .map(|cell| cell.trim().to_string())
        .collect()
}

/// 判断一行中是否包含至少一个未转义的 `|`。
pub(crate) fn has_unescaped_pipe(line: &str) -> bool {
    let mut chars = line.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch == '\\' && chars.peek() == Some(&'|') {
            chars.next();
            continue;
        }
        if ch == '|' {
            return true;
        }
    }
    false
}

/// 解析对齐说明单元格（例如 `---`, `:---`, `---:`, `:---:`）为 TableAlignment。
pub(crate) fn parse_alignment_spec(spec: &str) -> TableAlignment {
    let trimmed = spec.trim();
    // 必须包含至少一个 '-' 才视为有效对齐语法，否则返回 Default
    if !trimmed.chars().any(|c| c == '-') {
        return TableAlignment::Default;
    }

    let starts_with_colon = trimmed.starts_with(':');
    let ends_with_colon = trimmed.ends_with(':');

    match (starts_with_colon, ends_with_colon) {
        (true, true) => TableAlignment::Center,
        (true, false) => TableAlignment::Left,
        (false, true) => TableAlignment::Right,
        (false, false) => TableAlignment::Default,
    }
}

/// 判断给定行是否符合“表头 + 对齐行”的表头行（header）特征。
/// 这里的判断相对宽松：只要能按 `|` 切成至少 1 个单元格，并且这一行不是纯空白，就认为有潜力。
pub(crate) fn looks_like_table_header_line(line: &str) -> bool {
    let trimmed = line.trim();
    if trimmed.is_empty() || !has_unescaped_pipe(trimmed) {
        return false;
    }
    !split_pipe_line(trimmed).is_empty()
}

/// 判断是否为合法的对齐行（第二行），要求每个单元格只由 `:` 和 `-` 组成，且至少包含一个 `-`。
pub(crate) fn is_alignment_line(line: &str) -> bool {
    let cells = split_pipe_line(line);
    if cells.is_empty() {
        return false;
    }

    fn cell_is_alignment_spec(cell: &str) -> bool {
        let trimmed = cell.trim();
        if trimmed.is_empty() {
            return false;
        }
        if !trimmed.chars().any(|c| c == '-') {
            return false;
        }
        trimmed
            .chars()
            .all(|c| c == '-' || c == ':')
    }

    cells.iter().all(|c| cell_is_alignment_spec(c))
}

/// 判断一行是否看起来像表格的数据行：只要能拆成至少 1 个单元格即可。
pub(crate) fn looks_like_table_body_row(line: &str) -> bool {
    let trimmed = line.trim();
    if trimmed.is_empty() || !has_unescaped_pipe(trimmed) {
        return false;
    }
    !split_pipe_line(trimmed).is_empty()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_simple_pipe_table_model() {
        let markdown = "\
| col1 | col2 |
| :--- | ---: |
| a    | b    |
| c    | d    |
";

        let model = build_table_model(markdown).expect("table should parse");
        assert!(model.with_header_row);
        assert_eq!(model.alignments.len(), 2);
        assert_eq!(model.alignments[0], TableAlignment::Left);
        assert_eq!(model.alignments[1], TableAlignment::Right);

        assert_eq!(model.header.len(), 2);
        assert_eq!(
            model.header[0].content[0].text.as_deref(),
            Some("col1")
        );
        assert_eq!(
            model.header[1].content[0].text.as_deref(),
            Some("col2")
        );

        assert_eq!(model.rows.len(), 2);
        assert_eq!(
            model.rows[0].cells[0].content[0].text.as_deref(),
            Some("a")
        );
        assert_eq!(
            model.rows[0].cells[1].content[0].text.as_deref(),
            Some("b")
        );
    }

    #[test]
    fn parse_table_block_event_shape() {
        let markdown = "\
| col |
| --- |
| v   |
";

        let event = parse_table_markdown_to_model(markdown).expect("should produce BlockEvent");
        assert_eq!(event.block_type, BlockType::TableBlock);
        assert!(event.structured_content.is_none());
        assert!(event.raw_content_fallback.as_ref().unwrap().contains("col"));

        let attrs = event.attrs.expect("attrs should be present");
        let model: TableModel =
            serde_json::from_value(attrs).expect("attrs should deserialize into TableModel");
        assert_eq!(model.header.len(), 1);
        assert_eq!(
            model.header[0].content[0].text.as_deref(),
            Some("col")
        );
        assert_eq!(model.rows.len(), 1);
    }

    #[test]
    fn split_pipe_line_respects_escaped_pipes_trailing_pipes_and_empty_cells() {
        assert_eq!(
            split_pipe_line(r"| a\|b | `c\|d` |"),
            vec!["a|b", "`c|d`"]
        );
        assert_eq!(
            split_pipe_line(r"| a | b\|"),
            vec!["a", "b|"]
        );
        assert_eq!(
            split_pipe_line(r"| a | b\| |"),
            vec!["a", "b|"]
        );
        assert_eq!(
            split_pipe_line(r"| a | b\||"),
            vec!["a", "b|"]
        );
        assert_eq!(
            split_pipe_line(r"\|a | b"),
            vec!["|a", "b"]
        );
        assert_eq!(split_pipe_line("| | b |"), vec!["", "b"]);
        assert_eq!(split_pipe_line("| a | |"), vec!["a", ""]);
        assert_eq!(split_pipe_line("|  |  |"), vec!["", ""]);
        assert_eq!(split_pipe_line("||"), vec![""]);
        assert_eq!(split_pipe_line("|"), Vec::<String>::new());
        assert_eq!(
            split_pipe_line(r"| \*star\* | a\\b | a\\\|b | `a\\|b` |"),
            vec![r"\*star\*", r"a\\b", r"a\\|b", r"`a\|b`"]
        );
    }

    #[test]
    fn escaped_pipes_only_do_not_trigger_table_detection() {
        assert!(!looks_like_table_header_line(r"foo \| bar"));
        assert!(!looks_like_table_body_row(r"foo \| bar"));
        assert!(looks_like_table_header_line(r"| foo \| bar |"));
        assert!(looks_like_table_body_row(r"| foo \|"));
    }

    #[test]
    fn build_table_model_preserves_escaped_pipes_in_text_code_trailing_and_empty_cells() {
        let markdown = concat!(
            "| Head\\|1 | `H\\|2` |\n",
            "| :--- | ---: |\n",
            "| a\\|b | `x\\|y` |\n",
            "| \\*raw\\* | end\\|\n",
            "|  | a\\\\\\|b |\n",
            "| `c\\\\|d` |  |\n",
        );

        let cell_text = |cell: &TableCellModel| -> String {
            cell.content
                .iter()
                .filter_map(|fragment| fragment.text.as_deref())
                .collect()
        };

        let model = build_table_model(markdown).expect("table with escaped pipes should parse");
        assert_eq!(model.header.len(), 2);
        assert_eq!(cell_text(&model.header[0]), "Head|1");
        assert_eq!(cell_text(&model.header[1]), "H|2");
        assert_eq!(model.header[1].content[0].marks[0].r#type, "code");

        assert_eq!(model.rows.len(), 4);
        assert_eq!(cell_text(&model.rows[0].cells[0]), "a|b");
        assert_eq!(cell_text(&model.rows[0].cells[1]), "x|y");
        assert_eq!(model.rows[0].cells[1].content[0].marks[0].r#type, "code");

        assert_eq!(cell_text(&model.rows[1].cells[0]), "*raw*");
        assert!(model.rows[1].cells[0].content.iter().all(|f| f.marks.is_empty()));
        assert_eq!(cell_text(&model.rows[1].cells[1]), "end|");

        assert!(model.rows[2].cells[0].content.is_empty());
        assert_eq!(cell_text(&model.rows[2].cells[1]), r"a\|b");

        assert_eq!(cell_text(&model.rows[3].cells[0]), r"c\|d");
        assert_eq!(model.rows[3].cells[0].content[0].marks[0].r#type, "code");
        assert!(model.rows[3].cells[1].content.is_empty());
    }
}


