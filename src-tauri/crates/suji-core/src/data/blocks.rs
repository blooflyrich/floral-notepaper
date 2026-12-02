//! Markdown 块切分：把正文按语义块（段落 / 标题 / 列表项等）拆开，作为三方合并的最小单元。
//!
//! 采用「空行分段 + 连续列表行归为一块」的策略：
//! - 空行是 Markdown 中最稳定的块边界；
//! - 相邻的非空行若同属一个列表/引用块，合并为一块，避免把列表项拆散导致误判冲突。

/// 规范化换行并把文本切成块。连续空行折叠为一个边界。
pub fn split_blocks(text: &str) -> Vec<String> {
    let normalized = text.replace("\r\n", "\n").replace('\r', "\n");
    let mut blocks: Vec<String> = Vec::new();
    let mut current: Vec<&str> = Vec::new();

    for line in normalized.split('\n') {
        if line.trim().is_empty() {
            if !current.is_empty() {
                blocks.push(current.join("\n"));
                current.clear();
            }
        } else {
            current.push(line);
        }
    }
    if !current.is_empty() {
        blocks.push(current.join("\n"));
    }
    blocks
}

/// 把块重新拼成正文（用单个空行连接）。
pub fn join_blocks(blocks: &[String]) -> String {
    blocks.join("\n\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_on_blank_lines() {
        let blocks = split_blocks("# 标题\n\n第一段\n\n第二段");
        assert_eq!(blocks, vec!["# 标题", "第一段", "第二段"]);
    }

    #[test]
    fn normalizes_crlf_and_collapses_blank_runs() {
        let blocks = split_blocks("A\r\n\r\n\r\nB\r\nC");
        assert_eq!(blocks, vec!["A", "B\nC"]);
    }

    #[test]
    fn empty_text_has_no_blocks() {
        assert!(split_blocks("").is_empty());
        assert!(split_blocks("  \n\n ").is_empty());
    }

    #[test]
    fn round_trip_preserves_block_content() {
        let original = "标题\n\n段落一\n段落一续行\n\n- 列表1\n- 列表2";
        let joined = join_blocks(&split_blocks(original));
        assert_eq!(split_blocks(&joined), split_blocks(original));
    }
}
