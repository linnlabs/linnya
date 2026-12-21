use std::borrow::Cow;

/// CommonMark 块级容器前缀。
///
/// 内容列宽决定后续行能否留在容器内，层级决定平铺 `BlockEvent` 中的列表关系。
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Container {
    BlockQuote,
    ListItem { indent: usize, level: u8 },
}

/// 按 CommonMark §2.2 四列 tab stop 追踪行内列位置，确保跨多层容器剥离缩进时
/// 仅展开被部分消费的 tab，并保留代码正文自身的 tab 与缩进。
#[derive(Debug, Clone, Copy)]
pub(crate) struct LineCursor<'a> {
    line: &'a str,
    byte_pos: usize,
    col: usize,
    pending_spaces: usize,
}

impl<'a> LineCursor<'a> {
    pub(crate) fn new(line: &'a str) -> Self {
        Self {
            line,
            byte_pos: 0,
            col: 0,
            pending_spaces: 0,
        }
    }

    pub(crate) fn col(&self) -> usize {
        self.col
    }

    pub(crate) fn byte_pos(&self) -> usize {
        self.byte_pos
    }

    pub(crate) fn is_blank(&self) -> bool {
        self.line[self.byte_pos..]
            .bytes()
            .all(|byte| byte == b' ' || byte == b'\t')
    }

    pub(crate) fn peek_indent_columns(&self) -> usize {
        let mut columns = self.pending_spaces;
        let mut col = self.col + self.pending_spaces;
        for byte in self.line[self.byte_pos..].bytes() {
            match byte {
                b' ' => {
                    columns += 1;
                    col += 1;
                }
                b'\t' => {
                    let tab_width = 4 - (col % 4);
                    columns += tab_width;
                    col += tab_width;
                }
                _ => break,
            }
        }
        columns
    }

    pub(crate) fn consume_columns(&mut self, max_cols: usize) -> usize {
        let mut consumed = 0;
        while consumed < max_cols {
            if self.pending_spaces > 0 {
                let take = self.pending_spaces.min(max_cols - consumed);
                self.pending_spaces -= take;
                self.col += take;
                consumed += take;
                continue;
            }
            match self.line.as_bytes().get(self.byte_pos) {
                Some(b' ') => {
                    self.byte_pos += 1;
                    self.col += 1;
                    consumed += 1;
                }
                Some(b'\t') => {
                    let tab_width = 4 - (self.col % 4);
                    self.byte_pos += 1;
                    self.pending_spaces = tab_width;
                }
                _ => break,
            }
        }
        consumed
    }

    /// 仅在已消费完所有待展开空格（`pending_spaces == 0`）后返回原始切片。
    pub(crate) fn rest_raw(&self) -> &'a str {
        debug_assert_eq!(self.pending_spaces, 0);
        &self.line[self.byte_pos..]
    }

    pub(crate) fn rest_string(&self) -> Cow<'a, str> {
        if self.pending_spaces == 0 {
            Cow::Borrowed(&self.line[self.byte_pos..])
        } else {
            let mut result =
                String::with_capacity(self.pending_spaces + self.line.len() - self.byte_pos);
            for _ in 0..self.pending_spaces {
                result.push(' ');
            }
            result.push_str(&self.line[self.byte_pos..]);
            Cow::Owned(result)
        }
    }

    /// CommonMark §5.1：0-3 列前导空白 + `>` + 可选 1 列空白（若为 tab 则展开后消费 1 列）。
    pub(crate) fn try_consume_blockquote(&mut self) -> bool {
        let saved = *self;
        let ws = self.peek_indent_columns();
        if ws > 3 {
            return false;
        }
        self.consume_columns(ws);
        if self.pending_spaces == 0 && self.line.as_bytes().get(self.byte_pos) == Some(&b'>') {
            self.byte_pos += 1;
            self.col += 1;
            if matches!(self.line.as_bytes().get(self.byte_pos), Some(b' ' | b'\t')) {
                self.consume_columns(1);
            }
            true
        } else {
            *self = saved;
            false
        }
    }

    /// CommonMark §5.2：空行不终止列表项容器；非空行必须满足至少 `required` 列缩进。
    pub(crate) fn try_consume_list_indent(&mut self, required: usize) -> bool {
        if self.is_blank() {
            self.consume_columns(required);
            return true;
        }
        let saved = *self;
        if self.consume_columns(required) == required {
            true
        } else {
            *self = saved;
            false
        }
    }
}

pub(crate) fn match_containers<'a>(
    line: &'a str,
    containers: &[Container],
) -> (usize, LineCursor<'a>) {
    let (matched, cursor, _) = match_containers_with_first_quote(line, containers);
    (matched, cursor)
}

/// 匹配当前激活的容器前缀，同时记录首次消费 `>` 后的游标位置，
/// 以便普通引用行保持平铺模型下的内层 `>` 原文（不丢失嵌套层级），
/// 而围栏/缩进代码块仍按完整容器栈剥离全部外层前缀。
pub(crate) fn match_containers_with_first_quote<'a>(
    line: &'a str,
    containers: &[Container],
) -> (usize, LineCursor<'a>, Option<LineCursor<'a>>) {
    let mut cursor = LineCursor::new(line);
    let mut matched = 0;
    let mut first_quote_cursor = None;
    for container in containers {
        let ok = match container {
            Container::BlockQuote => {
                let consumed = cursor.try_consume_blockquote();
                if consumed && first_quote_cursor.is_none() {
                    first_quote_cursor = Some(cursor);
                }
                consumed
            }
            Container::ListItem { indent, .. } => cursor.try_consume_list_indent(*indent),
        };
        if !ok {
            break;
        }
        matched += 1;
    }
    (matched, cursor, first_quote_cursor)
}

/// 判断四格缩进块首行的首个非空白字符是否为中日韩文字或全角/中文标点。
/// 硬盘上已有的中文文档与 Agent 生成的正文常以四个半角空格做首行缩进；
/// 这类行按普通段落读取并保留行首空白，其余（ASCII 代码等）按 CommonMark §4.4 读为代码块。
pub(crate) fn starts_with_cjk_or_fullwidth_punct(text: &str) -> bool {
    let Some(ch) = text.trim_start_matches([' ', '\t']).chars().next() else {
        return false;
    };
    is_cjk_or_fullwidth_punct(ch)
}

fn is_cjk_or_fullwidth_punct(ch: char) -> bool {
    matches!(
        ch,
        // CJK 符号与标点（含全角空格 U+3000、顿号、句号、书名号、方头括号等）
        '\u{3000}'..='\u{303F}'
            // 日文平假名 / 片假名与片假名扩展
            | '\u{3040}'..='\u{30FF}'
            | '\u{31F0}'..='\u{31FF}'
            // 注音符号
            | '\u{3100}'..='\u{312F}'
            | '\u{31A0}'..='\u{31BF}'
            // 韩文字母与音节
            | '\u{1100}'..='\u{11FF}'
            | '\u{3130}'..='\u{318F}'
            | '\u{AC00}'..='\u{D7AF}'
            // CJK 部首与表意文字（基本区、扩展 A-I、兼容表意文字）
            | '\u{2E80}'..='\u{2EFF}'
            | '\u{2F00}'..='\u{2FDF}'
            | '\u{3400}'..='\u{4DBF}'
            | '\u{4E00}'..='\u{9FFF}'
            | '\u{F900}'..='\u{FAFF}'
            | '\u{20000}'..='\u{2EE5F}'
            | '\u{2F800}'..='\u{2FA1F}'
            | '\u{30000}'..='\u{323AF}'
            // 竖排/兼容/小写标点及全角标点与符号
            | '\u{FE10}'..='\u{FE1F}'
            | '\u{FE30}'..='\u{FE6F}'
            | '\u{FF01}'..='\u{FF60}'
            | '\u{FFE0}'..='\u{FFE6}'
            // 中文常用弯引号
            | '\u{2018}'
            | '\u{2019}'
            | '\u{201C}'
            | '\u{201D}'
    )
}

pub(crate) struct ParsedListItem<'a> {
    pub(crate) marker: &'a str,
    pub(crate) is_ordered: bool,
    pub(crate) leading_cols_from_line_start: usize,
    pub(crate) content_indent: usize,
    pub(crate) after_indent_cursor: LineCursor<'a>,
    pub(crate) content_trimmed_start: &'a str,
}

impl ParsedListItem<'_> {
    pub(crate) fn enter(&self, containers: &mut Vec<Container>) -> u8 {
        // 只看本行已匹配的父项。编号跨位会改变内容列宽，不会改变嵌套深度。
        // 选段首项或旧单块修订没有父项，沿用每两列一级，后续子项从这个层级继续。
        let parent = containers.iter().rev().find_map(|container| match container {
            Container::ListItem { level, .. } => Some(*level),
            Container::BlockQuote => None,
        });
        let level = match parent {
            Some(level) => level.saturating_add(1),
            None => (self.leading_cols_from_line_start / 2) as u8,
        };
        containers.push(Container::ListItem { indent: self.content_indent, level });
        level
    }
}

/// 解析列表项前缀（`-`/`*`/`+` 或 `\d+[.)]`）并按 CommonMark §5.2 计算该列表项的内容缩进列宽。
///
/// 在平铺文档模型中，独立或代码块后的深层列表项（例如 `    - 深内二`）序列化后会带有 4+ 空格，
/// 因此这里允许任意前导缩进，避免把平铺列表项误判为四格缩进代码块。
pub(crate) fn parse_list_item<'a>(cursor: &LineCursor<'a>) -> Option<ParsedListItem<'a>> {
    let mut c = *cursor;
    let leading_ws = c.peek_indent_columns();
    c.consume_columns(leading_ws);
    let marker_start_col = c.col();
    let rest = c.rest_raw();
    let bytes = rest.as_bytes();
    let first = *bytes.first()?;

    let (marker_len, is_ordered) = if matches!(first, b'-' | b'*' | b'+') {
        (1usize, false)
    } else if first.is_ascii_digit() {
        let digits = bytes.iter().take_while(|b| b.is_ascii_digit()).count();
        match bytes.get(digits) {
            Some(b'.' | b')') => (digits + 1, true),
            _ => return None,
        }
    } else {
        return None;
    };

    let marker = &rest[..marker_len];
    c.byte_pos += marker_len;
    c.col += marker_len;

    let after_marker = c.rest_raw();
    if !after_marker.is_empty() && !matches!(after_marker.as_bytes().first(), Some(b' ' | b'\t')) {
        return None;
    }

    let after_ws = c.peek_indent_columns();
    let mut trimmed_cursor = c;
    trimmed_cursor.consume_columns(after_ws);
    let content_trimmed_start = trimmed_cursor.rest_raw();

    // CommonMark §5.2：marker 后为空行或 >= 5 列空白时，列表项内容缩进按 marker 后 1 列计。
    let padding = if content_trimmed_start.is_empty() || after_ws >= 5 {
        1
    } else {
        after_ws.max(1)
    };
    let content_indent = leading_ws + marker_len + padding;

    let mut after_indent_cursor = c;
    after_indent_cursor.consume_columns(padding);

    Some(ParsedListItem {
        marker,
        is_ordered,
        leading_cols_from_line_start: marker_start_col,
        content_indent,
        after_indent_cursor,
        content_trimmed_start,
    })
}
