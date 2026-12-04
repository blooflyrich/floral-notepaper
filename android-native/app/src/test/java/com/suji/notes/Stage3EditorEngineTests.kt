package com.suji.notes

import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.TextFieldValue
import com.suji.notes.ui.editor.InlineFormat
import com.suji.notes.ui.editor.InlineSpan
import com.suji.notes.ui.editor.MarkdownEditHelpers
import com.suji.notes.ui.editor.MarkdownFormatAction
import com.suji.notes.ui.editor.MarkdownTextHistory
import com.suji.notes.ui.editor.PlainBlock
import com.suji.notes.ui.editor.PlainBlockOps
import com.suji.notes.ui.editor.PlainHtmlCodec
import com.suji.notes.ui.editor.SlashCommandEngine
import com.suji.notes.ui.editor.SlashCommandScope
import com.suji.notes.ui.editor.TextBlockKind
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class Stage3EditorEngineTests {

    @Test
    fun plainHtmlCodecRoundTripsOrderedListsLinksAndSanitizesUnsafeHref() {
        val pcHtml = """
            <h2>计划清单</h2>
            <ol><li>阅读<strong>需求</strong></li><li>访问<a href="https://suji.app/docs">素记文档</a>与<a href="javascript:alert(1)">危险链接</a></li></ol>
            <ul><li>无序条目</li></ul>
            <p><img src="images/n3/diagram.png" style="width: 64.6%" alt="架构图" /></p>
        """.trimIndent()

        val blocks = PlainHtmlCodec.parseHtmlToBlocks(pcHtml)
        val ordered = blocks.filterIsInstance<PlainBlock.Text>().filter { it.kind == TextBlockKind.ORDERED }
        assertEquals(2, ordered.size)
        assertEquals("阅读需求", ordered[0].text)
        assertTrue(ordered[1].text.contains("素记文档"))

        // 安全 https 链接完整保留，javascript: 协议被剥离但保留纯文本
        val linkSpans = ordered[1].spans.filter { it.format == InlineFormat.LINK }
        assertEquals(1, linkSpans.size)
        assertEquals("https://suji.app/docs", linkSpans[0].linkUrl)
        assertTrue(ordered[1].text.contains("危险链接"))

        val bullet = blocks.filterIsInstance<PlainBlock.Text>().filter { it.kind == TextBlockKind.BULLET }
        assertEquals(1, bullet.size)
        assertEquals("无序条目", bullet[0].text)

        val img = blocks.filterIsInstance<PlainBlock.Image>().single()
        assertEquals(65, img.widthPercent)

        val serialized = PlainHtmlCodec.blocksToStoredHtml(blocks)
        assertTrue(serialized.contains("<ol><li>阅读<strong>需求</strong></li>"))
        assertTrue(serialized.contains("""<a href="https://suji.app/docs">素记文档</a>"""))
        assertFalse(serialized.contains("javascript:"))
        assertTrue(serialized.contains("<ul><li>无序条目</li></ul>"))
        assertTrue(serialized.contains("""width="65%""""))

        // 幂等二次解析完全一致
        val reparsed = PlainHtmlCodec.parseHtmlToBlocks(serialized)
        assertEquals(serialized, PlainHtmlCodec.blocksToStoredHtml(reparsed))
    }

    @Test
    fun plainBlockOpsSplitsMergesNavigatesAndNumbersOrderedLists() {
        val b1 = PlainBlock.Text(
            id = "b1",
            text = "HelloWorld",
            kind = TextBlockKind.ORDERED,
            spans = listOf(InlineSpan(0, 10, InlineFormat.BOLD))
        )
        val split = PlainBlockOps.splitTextBlock(listOf(b1), "b1", 5)
        assertEquals(2, split.blocks.size)
        val left = split.blocks[0] as PlainBlock.Text
        val right = split.blocks[1] as PlainBlock.Text
        assertEquals("Hello", left.text)
        assertEquals("World", right.text)
        assertEquals(TextBlockKind.ORDERED, right.kind)
        assertEquals(listOf(InlineSpan(0, 5, InlineFormat.BOLD)), left.spans)
        assertEquals(listOf(InlineSpan(0, 5, InlineFormat.BOLD)), right.spans)
        assertEquals(1, PlainBlockOps.orderedListNumber(split.blocks, 0))
        assertEquals(2, PlainBlockOps.orderedListNumber(split.blocks, 1))

        // 空列表项按回车应自动退出列表变回正文段落
        val emptyBullet = PlainBlock.Text(id = "eb", text = "", kind = TextBlockKind.BULLET)
        val exitList = PlainBlockOps.splitTextBlock(listOf(emptyBullet), "eb", 0)
        assertEquals(1, exitList.blocks.size)
        assertEquals(TextBlockKind.PARAGRAPH, (exitList.blocks[0] as PlainBlock.Text).kind)

        // 行首退格：ORDERED 先降级为 PARAGRAPH，再按一次与上一文本块合并并精确偏移 spans
        val demote = PlainBlockOps.mergeBlockWithPrevious(split.blocks, right.id)
        assertEquals(2, demote.blocks.size)
        assertEquals(TextBlockKind.PARAGRAPH, (demote.blocks[1] as PlainBlock.Text).kind)

        val merged = PlainBlockOps.mergeBlockWithPrevious(demote.blocks, right.id)
        assertEquals(1, merged.blocks.size)
        val mergedBlock = merged.blocks[0] as PlainBlock.Text
        assertEquals("HelloWorld", mergedBlock.text)
        assertEquals(5, merged.cursorOffset)
        assertEquals(2, mergedBlock.spans.size)

        // 图片块后紧跟正文块行首退格：高亮选中图片防误删，且跨块导航自动跳过图片块
        val img = PlainBlock.Image(id = "img1", src = "images/n1/a.png")
        val tail = PlainBlock.Text(id = "t2", text = "尾段")
        val withMedia = listOf(mergedBlock, img, tail)
        val guardImg = PlainBlockOps.mergeBlockWithPrevious(withMedia, "t2")
        assertEquals("img1", guardImg.selectedMediaBlockId)
        assertEquals(3, guardImg.blocks.size)
        assertEquals("t2", PlainBlockOps.findAdjacentTextBlockId(withMedia, mergedBlock.id, forward = true))
        assertEquals(mergedBlock.id, PlainBlockOps.findAdjacentTextBlockId(withMedia, "t2", forward = false))
    }

    @Test
    fun plainBlockOpsAppliesLinkToSelectionAndCollapsedCaret() {
        val block = PlainBlock.Text(id = "p1", text = "打开官网查看")
        val (linked, caret) = PlainBlockOps.applyLinkSpan(block, 2, 4, "www.example.com")
        assertEquals(4, caret)
        val span = linked.spans.single()
        assertEquals(InlineFormat.LINK, span.format)
        assertEquals("https://www.example.com", span.linkUrl)
        assertEquals(2, span.start)
        assertEquals(4, span.end)

        val (inserted, endPos) = PlainBlockOps.applyLinkSpan(PlainBlock.Text(id = "p2", text = "参考："), 3, 3, "https://suji.app", "素记")
        assertEquals("参考：素记", inserted.text)
        assertEquals(5, endPos)
        assertEquals("https://suji.app", inserted.spans.single().linkUrl)
    }

    @Test
    fun slashCommandEngineGuardsUrlsAndRanksFrequentCommandsFirst() {
        assertNotNull(SlashCommandEngine.detectTrigger("/", 1))
        assertEquals("todo", SlashCommandEngine.detectTrigger("今天 /todo", 8)?.query)
        assertNull(SlashCommandEngine.detectTrigger("https://example.com", 8))
        assertNull(SlashCommandEngine.detectTrigger("images/n1/pic.png", 10))
        assertNull(SlashCommandEngine.detectTrigger("2026/12/04", 7))

        val usage1 = SlashCommandEngine.applyUsage(emptyMap(), "math", nowMillis = 1000L)
        val usage2 = SlashCommandEngine.applyUsage(usage1, "todo", nowMillis = 2000L)
        val usage3 = SlashCommandEngine.applyUsage(usage2, "todo", nowMillis = 3000L)

        val sorted = SlashCommandEngine.filterCommands(SlashCommandScope.MARKDOWN, "", usage3)
        assertEquals("todo", sorted[0].id)
        assertEquals("math", sorted[1].id)

        val plainOl = SlashCommandEngine.filterCommands(SlashCommandScope.PLAIN, "有序", emptyMap())
        assertTrue(plainOl.any { it.id == "ol" })
    }

    @Test
    fun markdownEditHelpersToggleFormatsReplaceSlashAndCoalesceHistory() {
        val bolded = MarkdownEditHelpers.applyFormat(TextFieldValue("素记", TextRange(0, 2)), MarkdownFormatAction.BOLD)
        assertEquals("**素记**", bolded.text)
        assertEquals(TextRange(2, 4), bolded.selection)

        val unbolded = MarkdownEditHelpers.applyFormat(bolded, MarkdownFormatAction.BOLD)
        assertEquals("素记", unbolded.text)
        assertEquals(TextRange(0, 2), unbolded.selection)

        val headed = MarkdownEditHelpers.applyFormat(TextFieldValue("标题行", TextRange(3)), MarkdownFormatAction.HEADING)
        assertEquals("## 标题行", headed.text)
        val unheaded = MarkdownEditHelpers.applyFormat(headed, MarkdownFormatAction.HEADING)
        assertEquals("标题行", unheaded.text)

        val slashVal = TextFieldValue("清单\n/todo", TextRange(8))
        val trig = SlashCommandEngine.detectTrigger(slashVal.text, 8)!!
        val replaced = MarkdownEditHelpers.applyMarkdownSlashSnippet(slashVal, trig, "todo")
        assertEquals("清单\n- [ ] ", replaced.text)

        val imgInserted = MarkdownEditHelpers.insertImageMarkdown(TextFieldValue("正文", TextRange(2)), "images/n1/a b.png")
        assertTrue(imgInserted.text.contains("![](<images/n1/a b.png>)"))

        val history = MarkdownTextHistory()
        val s0 = TextFieldValue("", TextRange(0))
        val s1 = TextFieldValue("a", TextRange(1))
        val s2 = TextFieldValue("ab", TextRange(2))
        val s3 = TextFieldValue("abc", TextRange(3))
        history.recordBeforeChange(s0, s1, nowMillis = 1000L)
        history.recordBeforeChange(s1, s2, nowMillis = 1200L) // 600ms 内单字合批
        history.recordBeforeChange(s2, s3, nowMillis = 2500L) // 超出 600ms 新建一步
        assertEquals("ab", history.undo(s3)?.text)
        assertEquals("", history.undo(s2)?.text)
        assertEquals("ab", history.redo(s0)?.text)
        assertEquals("abc", history.redo(s2)?.text)
    }

    @Test
    fun emptyDraftDetectorAndWordCountMatchV322Rules() {
        assertTrue(MarkdownEditHelpers.isEffectivelyEmpty("", "", emptyList(), false, ""))
        assertTrue(MarkdownEditHelpers.isEffectivelyEmpty("  ", "<p><br></p>&nbsp;", emptyList(), false, ""))
        assertFalse(MarkdownEditHelpers.isEffectivelyEmpty("标题", "", emptyList(), false, ""))
        assertFalse(MarkdownEditHelpers.isEffectivelyEmpty("", "<p><img src=\"images/a.png\" /></p>", emptyList(), false, ""))
        assertFalse(MarkdownEditHelpers.isEffectivelyEmpty("", "", listOf("灵感"), false, ""))
        assertFalse(MarkdownEditHelpers.isEffectivelyEmpty("", "", emptyList(), true, ""))
        assertFalse(MarkdownEditHelpers.isEffectivelyEmpty("", "", emptyList(), false, "masked"))

        assertEquals(6, MarkdownEditHelpers.countWords("素记", "<p>你好<strong>世界</strong></p>", isPlain = true))
        assertEquals(7, MarkdownEditHelpers.countWords("素记", "# 标题 正文", isPlain = false))
    }
}
