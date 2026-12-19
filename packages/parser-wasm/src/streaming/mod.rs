use crate::containers::{
    match_containers, match_containers_with_first_quote, parse_list_item,
    starts_with_cjk_or_fullwidth_punct, Container, LineCursor,
};
use crate::fenced_code::{self, code_block_event, CodeFence};
use crate::inline::parse_inline_markdown_to_fragments;
use crate::model::{BlockEvent, BlockType};
use crate::table::{
    is_alignment_line, looks_like_table_body_row, looks_like_table_header_line,
    parse_table_markdown_to_model,
};
use crate::{
    HEADING_RE, HR_RE, LATEX_START_BRACKET_RE, LATEX_START_DOLLAR_RE,
    LATEX_START_EQUATION_RE,
};

mod state;
mod html_block;

use state::{BlockState, DelimMatcher, LatexType};

/// 纯 Rust 的流式解析核心结构。
/// 对外由 wasm 层的 `StreamingParser` 包一层，统一做 JsValue 序列化。
pub(crate) struct StreamingParserCore {
    pub(crate) buffer: String,
    // 指向 buffer 中尚未消费的起始字节偏移，避免小片流式下反复整段搬移剩余内容。
    buffer_start: usize,
    // JS 字符窗口使用 UTF-16 偏移；不能用 indexOf 反查，代码示例可能与后面的 HTML 完全相同。
    consumed_utf16: usize,
    current_block_state: BlockState,
    // 追踪当前激活的列表/引用容器，用于判定任意嵌套深度下的围栏与缩进代码块。
    containers: Vec<Container>,
    // CommonMark §4.4：四格缩进代码块不能中断段落或紧跟无空行的列表/引用文本行。
    can_start_indented_code: bool,
    // 随消费前缀增量维护的行间隔计数，保持 O(N) 线性时间，chunk 边界不能把紧凑列表变松散。
    trailing_line_breaks: u8,
    previous_event_is_list: bool,
}

impl StreamingParserCore {
    fn html_comment_event(raw: &str) -> BlockEvent {
        BlockEvent {
            block_type: BlockType::HtmlComment,
            raw_content_fallback: Some(raw.trim().to_string()),
            structured_content: None,
            language: None,
            level: None,
            list_type: None,
            list_level: None,
            attrs: None,
        }
    }

    pub(crate) fn new() -> Self {
        StreamingParserCore {
            buffer: String::new(),
            buffer_start: 0,
            consumed_utf16: 0,
            current_block_state: BlockState::Idle,
            containers: Vec::new(),
            can_start_indented_code: true,
            trailing_line_breaks: 2,
            previous_event_is_list: false,
        }
    }

    fn line_breaks_after(mut count: u8, prefix: &str) -> u8 {
        for ch in prefix.chars() {
            if ch == '\n' {
                count = (count + 1).min(2);
            } else if !ch.is_whitespace() {
                count = 0;
            }
        }
        count
    }

    fn flush_paragraph(state: &mut BlockState, events: &mut Vec<BlockEvent>) {
        if let BlockState::InParagraph { mut lines } =
            std::mem::replace(state, BlockState::Idle)
        {
            Self::flush_base_paragraph(events, &mut lines);
        }
    }

    fn emit_table_block(
        events: &mut Vec<BlockEvent>,
        header_line: &str,
        align_line: &str,
        body_lines: &[String],
    ) {
        let mut table_text = String::new();
        table_text.push_str(header_line);
        table_text.push('\n');
        table_text.push_str(align_line);
        table_text.push('\n');
        for line in body_lines {
            table_text.push_str(line);
            table_text.push('\n');
        }

        if let Some(table_event) = parse_table_markdown_to_model(&table_text) {
            events.push(table_event);
        } else if !table_text.trim().is_empty() {
            let trimmed = table_text.trim();
            let fragments = parse_inline_markdown_to_fragments(trimmed);
            events.push(BlockEvent {
                block_type: BlockType::BaseBlock,
                raw_content_fallback: Some(trimmed.to_string()),
                structured_content: Some(fragments),
                language: None,
                level: None,
                list_type: None,
                list_level: None,
                attrs: None,
            });
        }
    }

    fn retain_meaningful_events(events: &mut Vec<BlockEvent>) {
        events.retain(|event| {
            event.block_type == BlockType::HorizontalRuleBlock
                || event.block_type == BlockType::CodeBlock
                || event
                    .raw_content_fallback
                    .as_ref()
                    .map_or(false, |s| !s.trim().is_empty())
                || event
                    .structured_content
                    .as_ref()
                    .map_or(false, |sc| !sc.is_empty())
        });
    }

    /// 处理一个文本 chunk，返回新增产生的 BlockEvent 列表。
    pub(crate) fn process_chunk(&mut self, chunk: &str) -> Vec<BlockEvent> {
        self.buffer.push_str(chunk);
        let mut events = self.extract_blocks_from_buffer(false);
        crate::promote_standalone_images(&mut events);
        crate::normalize_list_spacing(&mut events, &mut self.previous_event_is_list);
        events
    }

    /// 结束解析，处理缓冲区剩余内容，返回最终产生的 BlockEvent 列表。
    pub(crate) fn finalize_parsing(&mut self) -> Vec<BlockEvent> {
        let mut events = self.extract_blocks_from_buffer(true);

        match std::mem::replace(&mut self.current_block_state, BlockState::Idle) {
            BlockState::InCodeBlock { fence, content, .. } => {
                events.push(fence.event(&content));
            }
            BlockState::InIndentedCodeBlock { content, .. } => {
                // CommonMark §4.4：缩进代码块尾部的空行不属于代码正文，直接丢弃 pending_blanks。
                events.push(code_block_event(&content, None));
            }
            BlockState::InParagraph { mut lines } => {
                Self::flush_base_paragraph(&mut events, &mut lines);
            }
            BlockState::InHtmlBlock(block) => block.finish(&mut events),
            BlockState::InLatexBlock {
                accumulated_content,
                ..
            } => {
                let tail = &self.buffer[self.buffer_start..];
                let final_content =
                    format!("{}{}", accumulated_content, tail).trim().to_string();
                if !final_content.is_empty() {
                    events.push(BlockEvent {
                        block_type: BlockType::LatexBlock,
                        raw_content_fallback: Some(final_content),
                        structured_content: None,
                        language: None,
                        level: None,
                        list_type: None,
                        list_level: None,
                        attrs: None,
                    });
                }
            }
            BlockState::InTableBlock {
                header_line,
                align_line,
                body_lines,
                ..
            } => {
                Self::emit_table_block(&mut events, &header_line, &align_line, &body_lines);
            }
            BlockState::Idle => {}
        }

        self.buffer.clear();
        self.consumed_utf16 = 0;
        self.buffer_start = 0;
        self.containers.clear();
        self.can_start_indented_code = true;

        Self::retain_meaningful_events(&mut events);
        crate::promote_standalone_images(&mut events);
        crate::normalize_list_spacing(&mut events, &mut self.previous_event_is_list);
        events
    }

    fn flush_base_paragraph(events: &mut Vec<BlockEvent>, paragraph: &mut String) {
        let raw_text = paragraph.trim_end().to_string();
        paragraph.clear();

        if raw_text.trim().is_empty() {
            return;
        }

        let fragments = parse_inline_markdown_to_fragments(&raw_text);
        events.push(BlockEvent {
            block_type: BlockType::BaseBlock,
            raw_content_fallback: Some(raw_text.clone()),
            structured_content: Some(fragments),
            language: None,
            level: None,
            list_type: None,
            list_level: None,
            attrs: None,
        });
    }

    fn match_latex_opener(rest: &str) -> Option<(LatexType, &'static str, &'static [u8])> {
        if LATEX_START_DOLLAR_RE.is_match(rest) {
            Some((LatexType::Dollar, "$$", b"$$"))
        } else if LATEX_START_BRACKET_RE.is_match(rest) {
            Some((LatexType::Bracket, "\\[", b"\\]"))
        } else if LATEX_START_EQUATION_RE.is_match(rest) {
            Some((
                LatexType::Equation,
                "\\begin{equation}",
                b"\\end{equation}",
            ))
        } else {
            None
        }
    }

    /// 从当前 buffer 中提取尽可能多的完整块。
    fn extract_blocks_from_buffer(&mut self, is_final: bool) -> Vec<BlockEvent> {
        let mut events = Vec::new();
        let mut consumed_offset = self.buffer_start;
        let mut line_breaks = self.trailing_line_breaks;
        let mut last_counted = self.buffer_start;
        let mut measured = self.buffer_start;

        loop {
            if consumed_offset >= self.buffer.len() {
                break;
            }

            let current_slice = &self.buffer[consumed_offset..];
            if current_slice.is_empty() {
                break;
            }

            match self.current_block_state {
                BlockState::Idle | BlockState::InParagraph { .. } => {
                    let Some((line, consumed)) = fenced_code::first_line(current_slice, is_final)
                    else {
                        break;
                    };
                    let has_newline = current_slice[..consumed].ends_with('\n');

                    // 纯空行：冲刷段落，关闭未延续的引用容器但保留外层列表容器。
                    if LineCursor::new(line).is_blank() {
                        Self::flush_paragraph(&mut self.current_block_state, &mut events);
                        let (matched, _) = match_containers(line, &self.containers);
                        self.containers.truncate(matched);
                        self.can_start_indented_code = true;
                        consumed_offset += consumed;
                        continue;
                    }

                    let (matched, mut cursor, mut first_quote_cursor) =
                        match_containers_with_first_quote(line, &self.containers);
                    let mut new_containers = self.containers[..matched].to_vec();
                    while cursor.try_consume_blockquote() {
                        if first_quote_cursor.is_none() {
                            first_quote_cursor = Some(cursor);
                        }
                        new_containers.push(Container::BlockQuote);
                    }
                    let has_blockquote = first_quote_cursor.is_some();

                    // 引用内的空行（例如 `>` 或 `>   `）：保留引用与外层列表容器，且允许后续缩进代码。
                    if cursor.is_blank() {
                        Self::flush_paragraph(&mut self.current_block_state, &mut events);
                        self.containers = new_containers;
                        self.can_start_indented_code = true;
                        consumed_offset += consumed;
                        continue;
                    }

                    // 1. 围栏代码块（支持顶层、任意嵌套列表、引用及引用套列表/列表套引用）。
                    if let Some(fence) = CodeFence::open_from_cursor(&cursor) {
                        Self::flush_paragraph(&mut self.current_block_state, &mut events);
                        self.containers = new_containers.clone();
                        self.can_start_indented_code = true;
                        self.current_block_state = BlockState::InCodeBlock {
                            containers: new_containers,
                            fence,
                            content: String::new(),
                        };
                        consumed_offset += consumed;
                        continue;
                    }

                    let relative_indent = cursor.peek_indent_columns();
                    let rest = cursor.rest_string();
                    let is_idle = matches!(self.current_block_state, BlockState::Idle);
                    // 四格缩进块首行以中日韩文字或全角标点开头时，按中文首行缩进段落读取，其余按代码读取。
                    let can_open_indented_code = is_idle
                        && self.can_start_indented_code
                        && relative_indent >= 4
                        && !starts_with_cjk_or_fullwidth_punct(&rest);

                    // 表格和列表也会消费含标记的整行，先锁定属于 HTML 的原始范围。
                    if line.contains('<') {
                        let mut html_containers = new_containers.clone();
                        // 引用/列表的正文在平铺模型里按行发出，Idle 不一定意味着段落已经结束。
                        let paragraph_start = new_containers.len() > matched
                            || matched < self.containers.len()
                            || (is_idle && self.can_start_indented_code);
                        if let Some(opening) = html_block::open(
                            cursor, &mut html_containers, paragraph_start,
                            current_slice, consumed, is_final,
                        ) {
                            if matches!(opening, html_block::Opening::Incomplete) { break; }
                            Self::flush_paragraph(&mut self.current_block_state, &mut events);
                            self.containers = html_containers;
                            self.can_start_indented_code = true;
                            self.consumed_utf16 += self.buffer[measured..consumed_offset].encode_utf16().count();
                            measured = consumed_offset;
                            match opening {
                                html_block::Opening::Block(mut block) => {
                                    block.set_start(self.consumed_utf16);
                                    if block.consume(&current_slice[..consumed], cursor.byte_pos()) {
                                        block.finish(&mut events);
                                    } else {
                                        self.current_block_state = BlockState::InHtmlBlock(block);
                                    }
                                    consumed_offset += consumed;
                                }
                                html_block::Opening::MultilineTag(length) => {
                                    events.push(html_block::event(&current_slice[..length], self.consumed_utf16));
                                    consumed_offset += length;
                                }
                                html_block::Opening::Incomplete => unreachable!(),
                            }
                            continue;
                        }
                    }

                    // 3. 表格开头（header 行 + 对齐行，0-3 列相对缩进）。
                    if !has_blockquote
                        && relative_indent <= 3
                        && looks_like_table_header_line(&rest)
                    {
                        match fenced_code::first_line(&current_slice[consumed..], is_final) {
                            None if !is_final => {
                                // 只有表头行完整，保守等待下一个 chunk 补齐对齐行。
                                break;
                            }
                            Some((second_line, second_consumed)) => {
                                let (_, second_cursor) =
                                    match_containers(second_line, &new_containers);
                                let second_rest = second_cursor.rest_string();
                                if is_alignment_line(&second_rest) {
                                    Self::flush_paragraph(&mut self.current_block_state, &mut events);
                                    self.containers = new_containers.clone();
                                    self.can_start_indented_code = true;
                                    self.current_block_state = BlockState::InTableBlock {
                                        containers: new_containers,
                                        header_line: rest.into_owned(),
                                        align_line: second_rest.into_owned(),
                                        body_lines: Vec::new(),
                                    };
                                    consumed_offset += consumed + second_consumed;
                                    continue;
                                }
                            }
                            None => {}
                        }
                    }

                    // 4. 水平分割线（0-3 列相对缩进，避免把缩进代码里的 `----` 误判为分割线）。
                    if !has_blockquote && relative_indent <= 3 && HR_RE.is_match(&rest) {
                        let trimmed_hr = rest.trim();
                        if HR_RE
                            .find(trimmed_hr)
                            .map_or(false, |m| m.as_str() == trimmed_hr)
                        {
                            Self::flush_paragraph(&mut self.current_block_state, &mut events);
                            self.containers = new_containers;
                            self.can_start_indented_code = true;
                            events.push(BlockEvent {
                                block_type: BlockType::HorizontalRuleBlock,
                                raw_content_fallback: None,
                                structured_content: None,
                                language: None,
                                level: None,
                                list_type: None,
                                list_level: None,
                                attrs: None,
                            });
                            consumed_offset += consumed;
                            continue;
                        }
                    }

                    // 5. LaTeX 块开始（0-3 列相对缩进）。
                    if !has_blockquote && relative_indent <= 3 {
                        if let Some((latex_type, delim_str, end_pattern)) =
                            Self::match_latex_opener(&rest)
                        {
                            Self::flush_paragraph(&mut self.current_block_state, &mut events);
                            self.containers = new_containers;
                            self.can_start_indented_code = true;
                            let search_from = cursor.byte_pos();
                            let delim_end = search_from
                                + line[search_from..].find(delim_str).unwrap_or(0)
                                + delim_str.len();
                            self.current_block_state = BlockState::InLatexBlock {
                                latex_type,
                                matcher: DelimMatcher::new(end_pattern),
                                accumulated_content: String::new(),
                            };
                            consumed_offset += delim_end;
                            continue;
                        }
                    }

                    // 6. 列表项（含任意层级平铺列表项；引用内四格缩进代码优先按缩进代码处理）。
                    let quote_indented_code = has_blockquote && can_open_indented_code;
                    if !quote_indented_code {
                        if let Some(item) = parse_list_item(&cursor) {
                            Self::flush_paragraph(&mut self.current_block_state, &mut events);
                            let indent_level = item.enter(&mut new_containers);

                            // 列表首行直接开围栏（如 `- ```ts` 或 `- > ```ts`）。
                            let mut after_item_cursor = item.after_indent_cursor;
                            let mut fence_containers = new_containers.clone();
                            while after_item_cursor.try_consume_blockquote() {
                                fence_containers.push(Container::BlockQuote);
                            }
                            if let Some(fence) = CodeFence::open_from_cursor(&after_item_cursor) {
                                self.containers = fence_containers.clone();
                                self.can_start_indented_code = true;
                                self.current_block_state = BlockState::InCodeBlock {
                                    containers: fence_containers,
                                    fence,
                                    content: String::new(),
                                };
                                consumed_offset += consumed;
                                continue;
                            }

                            self.containers = new_containers;
                            self.can_start_indented_code = false;
                            if let Some(quote_cursor) = first_quote_cursor {
                                let quote_text = quote_cursor.rest_string().trim().to_string();
                                if !quote_text.is_empty() {
                                    let fragments = parse_inline_markdown_to_fragments(&quote_text);
                                    events.push(BlockEvent {
                                        block_type: BlockType::QuoteBlock,
                                        raw_content_fallback: Some(quote_text),
                                        structured_content: Some(fragments),
                                        language: None,
                                        level: None,
                                        list_type: None,
                                        list_level: None,
                                        attrs: None,
                                    });
                                }
                            } else if !item.content_trimmed_start.trim().is_empty() {
                                let raw_text = item.content_trimmed_start.trim_end().to_string();
                                let list_type = if item.is_ordered {
                                    Some("ordered".to_string())
                                } else {
                                    Some("bullet".to_string())
                                };
                                line_breaks = Self::line_breaks_after(
                                    line_breaks,
                                    &self.buffer[last_counted..consumed_offset],
                                );
                                last_counted = consumed_offset;
                                let blank_before = line_breaks >= 2;
                                let fragments = parse_inline_markdown_to_fragments(&raw_text);
                                events.push(BlockEvent {
                                    block_type: BlockType::ListItemBlock,
                                    raw_content_fallback: Some(raw_text),
                                    structured_content: Some(fragments),
                                    language: None,
                                    level: Some(indent_level),
                                    list_type,
                                    list_level: Some(indent_level),
                                    attrs: Some(crate::list_item_attributes(
                                        item.marker,
                                        blank_before,
                                    )),
                                });
                            }
                            consumed_offset += consumed;
                            continue;
                        }
                    }

                    // 7. 标题（0-3 列相对缩进，避免把缩进代码里的 `# comment` 误判为标题）。
                    if !has_blockquote && relative_indent <= 3 {
                        if let Some(captures) = HEADING_RE.captures(&rest) {
                            Self::flush_paragraph(&mut self.current_block_state, &mut events);
                            self.containers = new_containers;
                            self.can_start_indented_code = true;
                            let level = captures.name("level").unwrap().as_str().len() as u8;
                            let heading_content =
                                captures.name("content").unwrap().as_str().trim().to_string();
                            if !heading_content.is_empty() {
                                let fragments =
                                    parse_inline_markdown_to_fragments(&heading_content);
                                events.push(BlockEvent {
                                    block_type: BlockType::HeadingBlock,
                                    raw_content_fallback: Some(heading_content),
                                    structured_content: Some(fragments),
                                    language: None,
                                    level: Some(level),
                                    list_type: None,
                                    list_level: None,
                                    attrs: None,
                                });
                            }
                            consumed_offset += consumed;
                            continue;
                        }
                    }

                    // 8. 四格缩进代码块（CommonMark §4.4：仅在非段落续行、非紧跟列表/引用正文、
                    // 且首行不以中日韩文字或全角标点开头时生效）。
                    if can_open_indented_code {
                        cursor.consume_columns(4);
                        let mut content = cursor.rest_string().into_owned();
                        if has_newline {
                            content.push('\n');
                        }
                        self.containers = new_containers.clone();
                        self.can_start_indented_code = true;
                        self.current_block_state = BlockState::InIndentedCodeBlock {
                            containers: new_containers,
                            content,
                            pending_blanks: Vec::new(),
                        };
                        consumed_offset += consumed;
                        continue;
                    }

                    // 9. 引用正文行：平铺模型下只剥掉最外层 `>`，保留内层 `>` 以免嵌套引用写出丢层级。
                    if let Some(quote_cursor) = first_quote_cursor {
                        Self::flush_paragraph(&mut self.current_block_state, &mut events);
                        self.containers = new_containers;
                        self.can_start_indented_code = false;
                        let quote_text = quote_cursor.rest_string().trim().to_string();
                        if !quote_text.is_empty() {
                            let fragments = parse_inline_markdown_to_fragments(&quote_text);
                            events.push(BlockEvent {
                                block_type: BlockType::QuoteBlock,
                                raw_content_fallback: Some(quote_text),
                                structured_content: Some(fragments),
                                language: None,
                                level: None,
                                list_type: None,
                                list_level: None,
                                attrs: None,
                            });
                        }
                        consumed_offset += consumed;
                        continue;
                    }

                    // 10. 普通段落行：顶层保留行首空白（兼容编辑器/旧版与中文四格缩进）；
                    // 列表等容器内的续段在剥离容器缩进后不再保留多余前导空白。
                    let para_line = if new_containers.is_empty() {
                        rest.as_ref()
                    } else {
                        rest.trim_start_matches([' ', '\t'])
                    };
                    self.containers = new_containers;
                    self.can_start_indented_code = false;
                    match &mut self.current_block_state {
                        BlockState::InParagraph { lines } => {
                            lines.push('\n');
                            lines.push_str(para_line);
                        }
                        BlockState::Idle => {
                            self.current_block_state = BlockState::InParagraph {
                                lines: para_line.to_string(),
                            };
                        }
                        _ => unreachable!(),
                    }
                    consumed_offset += consumed;
                    continue;
                }
                BlockState::InCodeBlock {
                    ref containers,
                    ref fence,
                    ref mut content,
                } => {
                    let Some((line, consumed)) = fenced_code::first_line(current_slice, is_final)
                    else {
                        break;
                    };
                    let (matched, mut cursor) = match_containers(line, containers);
                    if matched < containers.len() {
                        // 非空行缩进不足或引用结束：按 CommonMark 容器规则提前闭合围栏并重解析本行。
                        events.push(fence.event(content));
                        self.containers.truncate(matched);
                        self.can_start_indented_code = true;
                        self.current_block_state = BlockState::Idle;
                        continue;
                    }
                    if fence.closes_from_cursor(&cursor) {
                        events.push(fence.event(content));
                        self.can_start_indented_code = true;
                        self.current_block_state = BlockState::Idle;
                    } else {
                        fence.append_cursor_line(
                            content,
                            &mut cursor,
                            current_slice[..consumed].ends_with('\n'),
                        );
                    }
                    consumed_offset += consumed;
                    continue;
                }
                BlockState::InIndentedCodeBlock {
                    ref containers,
                    ref mut content,
                    ref mut pending_blanks,
                } => {
                    let Some((line, consumed)) = fenced_code::first_line(current_slice, is_final)
                    else {
                        break;
                    };
                    let (matched, mut cursor) = match_containers(line, containers);
                    if matched == containers.len() && cursor.is_blank() {
                        cursor.consume_columns(4);
                        pending_blanks.push(cursor.rest_string().into_owned());
                        consumed_offset += consumed;
                        continue;
                    }
                    if matched == containers.len() && cursor.peek_indent_columns() >= 4 {
                        for blank in pending_blanks.drain(..) {
                            content.push_str(&blank);
                            content.push('\n');
                        }
                        cursor.consume_columns(4);
                        content.push_str(&cursor.rest_string());
                        if current_slice[..consumed].ends_with('\n') {
                            content.push('\n');
                        }
                        consumed_offset += consumed;
                        continue;
                    }
                    // 遇到非缩进行或退出容器：结束缩进代码块并丢弃尾部空行，交回 Idle 重解析本行。
                    events.push(code_block_event(content, None));
                    self.containers.truncate(matched);
                    self.can_start_indented_code = true;
                    self.current_block_state = BlockState::Idle;
                    continue;
                }
                BlockState::InHtmlBlock(ref mut block) => {
                    let Some((line, consumed)) = fenced_code::first_line(current_slice, is_final) else {
                        break;
                    };
                    let (matched, cursor) = match_containers(line, &self.containers);
                    let outside = matched < self.containers.len() || block.ends_before(&cursor);
                    if !outside { consumed_offset += consumed; }
                    if outside || block.consume(&current_slice[..consumed], cursor.byte_pos()) {
                        if let BlockState::InHtmlBlock(done) =
                            std::mem::replace(&mut self.current_block_state, BlockState::Idle)
                        {
                            done.finish(&mut events);
                        }
                        self.containers.truncate(matched);
                        self.can_start_indented_code = true;
                    }
                    continue;
                }
                BlockState::InLatexBlock {
                    ref latex_type,
                    ref mut matcher,
                    ref mut accumulated_content,
                } => {
                    let mut consumed_in_slice = 0;
                    let mut found_end_marker = false;

                    // 结束符只含 ASCII，但公式正文必须按 Unicode 字符累积。
                    // char_indices 保留字节偏移，避免消费 buffer 时落在 UTF-8 字符中间。
                    for (idx, character) in current_slice.char_indices() {
                        let matched = character.is_ascii() && matcher.feed_byte(character as u8);
                        if !character.is_ascii() {
                            matcher.reset_after_match();
                        }
                        if matched {
                            if matcher.end_marker_len > 0 {
                                let chars_to_remove = matcher.end_marker_len - 1;
                                if accumulated_content.len() >= chars_to_remove {
                                    let final_len =
                                        accumulated_content.len() - chars_to_remove;
                                    accumulated_content.truncate(final_len);
                                }
                            }

                            let final_event_content =
                                accumulated_content.trim().to_string();
                            if !final_event_content.is_empty() {
                                events.push(BlockEvent {
                                    block_type: BlockType::LatexBlock,
                                    raw_content_fallback: Some(final_event_content.clone()),
                                    structured_content: None,
                                    language: None,
                                    level: None,
                                    list_type: None,
                                    list_level: None,
                                    attrs: None,
                                });
                            }

                            consumed_in_slice = idx + 1;
                            matcher.reset_after_match();
                            self.current_block_state = BlockState::Idle;
                            self.can_start_indented_code = true;
                            found_end_marker = true;
                            break;
                        } else {
                            accumulated_content.push(character);
                        }
                    }

                    consumed_offset += if found_end_marker {
                        consumed_in_slice
                    } else {
                        current_slice.len()
                    };

                    if found_end_marker {
                        continue;
                    }
                }
                BlockState::InTableBlock {
                    ref containers,
                    ref header_line,
                    ref align_line,
                    ref mut body_lines,
                } => {
                    // 在表格状态下，逐行消费：剥离与表头一致的容器前缀，
                    // 只要行看起来像表格 body 行，就加入 body_lines；
                    // 一旦遇到非表格行或退出容器，则结束表格并交由 Idle 重新解析本行。
                    let Some((line, consumed)) = fenced_code::first_line(current_slice, is_final)
                    else {
                        break;
                    };
                    let (matched, cursor) = match_containers(line, containers);
                    let table_row = cursor.rest_string();
                    if matched == containers.len() && looks_like_table_body_row(&table_row)
                        && !html_block::starts_block(&table_row, true)
                    {
                        body_lines.push(table_row.into_owned());
                        consumed_offset += consumed;
                    } else {
                        Self::emit_table_block(&mut events, header_line, align_line, body_lines);
                        self.containers.truncate(matched);
                        self.current_block_state = BlockState::Idle;
                        self.can_start_indented_code = true;
                    }
                }
            }
        }

        if consumed_offset > self.buffer_start {
            self.consumed_utf16 += self.buffer[measured..consumed_offset].encode_utf16().count();
            line_breaks = Self::line_breaks_after(
                line_breaks,
                &self.buffer[last_counted..consumed_offset],
            );
            self.trailing_line_breaks = line_breaks;
            if consumed_offset >= self.buffer.len() {
                self.buffer.clear();
                self.buffer_start = 0;
            } else if consumed_offset >= 4096 && consumed_offset * 2 >= self.buffer.len() {
                self.buffer.drain(..consumed_offset);
                self.buffer_start = 0;
            } else {
                self.buffer_start = consumed_offset;
            }
        }

        Self::retain_meaningful_events(&mut events);
        events
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::BlockType;
    use crate::table::TableModel;

    /// 帮助函数：一次性把输入字符串喂给 StreamingParserCore，并收集全部事件。
    fn parse_with_core(input: &str) -> Vec<crate::model::BlockEvent> {
        let mut core = StreamingParserCore::new();
        let mut events = core.process_chunk(input);
        let mut tail = core.finalize_parsing();
        events.append(&mut tail);
        events
    }

    #[test]
    fn streaming_core_parses_simple_heading_and_paragraph() {
        let input = "# Title\n\nParagraph";
        let events = parse_with_core(input);
        assert_eq!(events.len(), 2);
        assert_eq!(events[0].block_type, BlockType::HeadingBlock);
        assert_eq!(
            events[0].raw_content_fallback.as_deref(),
            Some("Title")
        );
        assert_eq!(events[1].block_type, BlockType::BaseBlock);
        assert_eq!(
            events[1].raw_content_fallback.as_deref(),
            Some("Paragraph")
        );
    }

    #[test]
    fn streaming_core_parses_horizontal_rule() {
        let input = "---\n";
        let events = parse_with_core(input);
        assert_eq!(events.len(), 1);
        let ev = &events[0];
        assert_eq!(ev.block_type, BlockType::HorizontalRuleBlock);
        assert!(ev.raw_content_fallback.is_none());
    }

    #[test]
    fn streaming_core_handles_chunked_input_consistently() {
        let full_input = "# Title\n\nParagraph";
        let full_events = parse_with_core(full_input);

        let mut core = StreamingParserCore::new();
        let mut events = core.process_chunk("# Title");
        events.extend(core.process_chunk("\n\nParagraph"));
        events.extend(core.finalize_parsing());

        assert_eq!(events.len(), full_events.len());
        for (e1, e2) in events.iter().zip(full_events.iter()) {
            assert_eq!(e1.block_type, e2.block_type);
            assert_eq!(e1.raw_content_fallback, e2.raw_content_fallback);
            assert_eq!(e1.language, e2.language);
            assert_eq!(e1.level, e2.level);
        }
    }

    #[test]
    fn streaming_core_preserves_comment_that_interrupts_paragraph() {
        let input = "Paragraph\n<!-- note\n\ncontinued -->\nNext";
        let events = parse_with_core(input);

        assert_eq!(events.len(), 3);
        assert_eq!(events[0].block_type, BlockType::BaseBlock);
        assert_eq!(events[1].block_type, BlockType::HtmlComment);
        assert_eq!(
            events[1].raw_content_fallback.as_deref(),
            Some("<!-- note\n\ncontinued -->")
        );
        assert_eq!(events[2].block_type, BlockType::BaseBlock);
    }

    #[test]
    fn streaming_core_preserves_comment_across_chunk_boundaries() {
        let mut core = StreamingParserCore::new();
        let mut events = core.process_chunk("Paragraph\n<!-- linnya-annotation:v1\n{\"id\":");
        events.extend(core.process_chunk("\"annotation-1\"}\n--"));
        events.extend(core.process_chunk(">\nNext"));
        events.extend(core.finalize_parsing());

        assert_eq!(events.len(), 3);
        assert_eq!(events[1].block_type, BlockType::HtmlComment);
        assert_eq!(
            events[1].raw_content_fallback.as_deref(),
            Some("<!-- linnya-annotation:v1\n{\"id\":\"annotation-1\"}\n-->")
        );
    }

    #[test]
    fn streaming_core_parses_lists_with_list_type_and_level() {
        let input = "1. Ordered\n2) Ordered2\n- Bullet\n  - IndentBullet\n";
        let events = parse_with_core(input);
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
    fn list_levels_follow_parent_content_columns_across_chunks() {
        let source = "9. 甲\n   - [x] 任务\n     + 子项\n10. 乙\n    1) 内层\n       - 孙项\n\n    2) 同级\n11. 丙\n\n段落\n\n10) 重开\n    * 子项";
        let levels = |events: Vec<BlockEvent>| {
            events.into_iter().filter_map(|event| event.list_level).collect::<Vec<_>>()
        };
        let expected = vec![0, 1, 2, 0, 1, 2, 1, 0, 0, 1];
        assert_eq!(levels(crate::legacy_parse_lines_to_block_events(source)), expected);
        for (split, _) in source.char_indices() {
            let mut core = StreamingParserCore::new();
            let mut events = core.process_chunk(&source[..split]);
            events.extend(core.process_chunk(&source[split..]));
            events.extend(core.finalize_parsing());
            assert_eq!(levels(events), expected, "chunk boundary {split}");
        }
        // 复制选段可能从深层列表开始，第一项没有父容器，下一项仍相对于它嵌套。
        assert_eq!(levels(parse_with_core("    10. 独立\n        - 子项")), vec![2, 3]);
        assert_eq!(levels(parse_with_core("  - 旧提议")), vec![1]);
    }

    #[test]
    fn streaming_core_keeps_markdown_hard_break_inside_one_base_block() {
        let input = "Line 1  \nLine 2";
        let events = parse_with_core(input);

        assert_eq!(events.len(), 1);
        assert_eq!(events[0].block_type, BlockType::BaseBlock);
        let fragments = events[0]
            .structured_content
            .as_ref()
            .expect("base block should have structured content");
        assert_eq!(fragments.len(), 3);
        assert_eq!(fragments[0].r#type, "text");
        assert_eq!(fragments[0].text.as_deref(), Some("Line 1"));
        assert_eq!(fragments[1].r#type, "hardBreak");
        assert_eq!(fragments[2].r#type, "text");
        assert_eq!(fragments[2].text.as_deref(), Some("Line 2"));
    }

    #[test]
    fn streaming_core_parses_fenced_code_block_in_mixed_content() {
        let input = "- one\n\n```ts\nconst x = 1\n```";
        let events = parse_with_core(input);

        assert_eq!(events.len(), 2);
        assert_eq!(events[0].block_type, BlockType::ListItemBlock);
        assert_eq!(events[1].block_type, BlockType::CodeBlock);
        assert_eq!(events[1].language.as_deref(), Some("ts"));
        assert_eq!(events[1].raw_content_fallback.as_deref(), Some("const x = 1"));
    }

    #[test]
    fn streaming_core_parses_simple_table_as_table_block() {
        let input = "\
| col1 | col2 |
| :--- | ---: |
| a    | b    |
";
        let events = parse_with_core(input);
        assert_eq!(events.len(), 1);
        let ev = &events[0];
        assert_eq!(ev.block_type, BlockType::TableBlock);
        // attrs 中应能还原 TableModel
        let attrs = ev.attrs.as_ref().expect("table attrs should exist");
        let model: TableModel =
            serde_json::from_value(attrs.clone()).expect("attrs should be valid TableModel");
        assert_eq!(model.header.len(), 2);
        assert_eq!(
            model.header[0].content[0].text.as_deref(),
            Some("col1")
        );
        assert_eq!(
            model.rows.len(),
            1,
            "table should have one data row in this example"
        );
    }

    #[test]
    fn streaming_core_parses_table_when_header_and_align_come_in_separate_chunks() {
        // 第一段只包含表头行（结尾带换行）
        let mut core = StreamingParserCore::new();
        let mut events = core.process_chunk("| col1 | col2 |\n");
        // 不应该立刻把这一行当作 BaseBlock 吃掉
        assert!(
            events.is_empty(),
            "header-only chunk should not be emitted as BaseBlock immediately"
        );

        // 第二段补上对齐行和一行数据
        events.extend(core.process_chunk(
            "| :--- | ---: |\n| a    | b    |\n",
        ));
        events.extend(core.finalize_parsing());

        // 现在应该能识别出一个 TableBlock
        let table_event = events
            .iter()
            .find(|ev| ev.block_type == BlockType::TableBlock)
            .expect("table block should be produced when header & align lines arrive across chunks");

        let attrs = table_event
            .attrs
            .as_ref()
            .expect("table attrs should exist for cross-chunk case as well");
        let model: TableModel =
            serde_json::from_value(attrs.clone()).expect("attrs should be valid TableModel");

        assert_eq!(model.header.len(), 2);
        assert_eq!(
            model.header[0].content[0].text.as_deref(),
            Some("col1")
        );
        assert_eq!(model.rows.len(), 1);
    }
    #[test]
    fn test_ai_table() {
        let markdown = "
> 注2：固态电池当前缺乏知识库内统一且可直接复核的现实 $/kWh 数据，因此成本栏以“趋势/定性”表述。[@bmfJHf][@LwFi4e]

| 维度 | 固态电池（SSB） | 氢燃料电池（HFC） | 钠离子电池（SIB） |
|---|---|---|---|
| 技术定位 | 液态锂电的进一步发展方向，目标是更高能量密度与安全性 [@bmfJHf] | 以燃料电池系统供能，竞争力取决于成本、寿命、基础设施和场景适配 [@MUnzrE][@zZvn9d] | 与锂电结构相似、材料体系更具资源可得性，强调低温/快充/成本与供应链优势 [@xTccHM][@8WTwEV] |
| 主要材料/路线 | 氧化物、硫化物、聚合物；Li金属/Si负极组合 [@YN8sHN] | 燃料电池系统、材料/组件/系统集成优化 [@MUnzrE] | layered oxides、PBA/Prussian white、polyanion、hard carbon [@TtxFEm] |
";
        let mut parser = StreamingParserCore::new();
        let events = parser.process_chunk(markdown);
        let mut all_events = events;
        all_events.extend(parser.finalize_parsing());

        let mut found_table = false;
        for event in all_events {
            if event.block_type == BlockType::TableBlock {
                found_table = true;
            }
        }
        assert!(found_table, "Table not found");
    }
    #[test]
    fn list_source_spacing_survives_every_chunk_boundary() {
        let source = "0) zero\n1) one\n\n2) loose\n  + nested\n\nParagraph.\n7. restart\n8. next";
        let mut whole = StreamingParserCore::new();
        let mut expected = whole.process_chunk(source);
        expected.extend(whole.finalize_parsing());
        let expected_lists: Vec<_> = expected.iter().filter(|e| e.block_type == BlockType::ListItemBlock).map(|e| e.attrs.clone()).collect();
        let spacings: Vec<_> = expected_lists.iter().map(|a| a.as_ref().unwrap()["separatorBefore"].as_str().unwrap()).collect();
        assert_eq!(spacings, vec!["loose", "tight", "loose", "tight", "loose", "tight"]);
        assert_eq!(expected_lists[0].as_ref().unwrap()["start"], 0);
        for split in 0..=source.len() {
            let mut core = StreamingParserCore::new();
            let mut events = core.process_chunk(&source[..split]);
            events.extend(core.process_chunk(&source[split..]));
            events.extend(core.finalize_parsing());
            let actual: Vec<_> = events.iter().filter(|e| e.block_type == BlockType::ListItemBlock).map(|e| e.attrs.clone()).collect();
            assert_eq!(actual, expected_lists, "chunk boundary {split}");
        }
    }

}
