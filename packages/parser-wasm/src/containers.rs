use std::borrow::Cow;

/// CommonMark 块级容器前缀。
///
/// 仅用于在解析阶段追踪围栏代码块与缩进代码块的相对缩进和退出边界，
/// 不改变对外输出的平铺 `BlockEvent` 结构。
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Container {
    BlockQuote,
    ListItem(usize),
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
    let mut cursor = LineCursor::new(line);
    let mut matched = 0;
    for container in containers {
        let ok = match container {
            Container::BlockQuote => cursor.try_consume_blockquote(),
            Container::ListItem(required) => cursor.try_consume_list_indent(*required),
        };
        if !ok {
            break;
        }
        matched += 1;
    }
    (matched, cursor)
}

pub(crate) struct ParsedListItem<'a> {
    pub(crate) marker: &'a str,
    pub(crate) is_ordered: bool,
    pub(crate) leading_cols_from_line_start: usize,
    pub(crate) content_indent: usize,
    pub(crate) after_indent_cursor: LineCursor<'a>,
    pub(crate) content_trimmed_start: &'a str,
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
