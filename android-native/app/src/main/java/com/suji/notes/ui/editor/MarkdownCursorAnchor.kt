package com.suji.notes.ui.editor

import java.net.URLDecoder
import kotlin.math.roundToInt

/** 从 Markdown 编辑态切入预览态时的一次性光标聚焦请求。 */
data class PreviewFocusRequest(
    val signal: Int,
    val cursorOffset: Int
)

/** 预览块级定位锚点：`blockIndex` 对应顶层 `MdBlock` 索引，`intraFraction` 表示块内纵向比例。 */
internal data class PreviewCursorAnchor(
    val blockIndex: Int,
    val intraFraction: Float,
    val atEnd: Boolean
)

/** 预解析缓存结果，用于在 IO/Default 线程完成 CommonMark 解析并在主线程首帧零耗时复用。 */
internal data class PreparsedMarkdownBlocks(
    val markdown: String,
    val effectiveHtml: Boolean,
    val blocks: List<MdBlock>
)

private val HTML_HINT_REGEX = Regex(
    """<\s*(?:div|span|table|br|p|center|font|u|mark|img|audio|source|section|blockquote|h[1-6])\b""",
    RegexOption.IGNORE_CASE
)
private val WORD_CHUNK_REGEX = Regex("""[\p{L}\p{N}]{2,12}""")

internal fun shouldRenderHtmlMarkdown(markdown: String, configFlag: Boolean): Boolean =
    configFlag || HTML_HINT_REGEX.containsMatchIn(markdown)

/**
 * 将 Markdown 源码光标偏移精准映射到预览顶层 `MdBlock` 索引与块内比例：
 * - 按文档顺序单调推进扫描游标，即使存在多条完全相同的待办或段落也能 1:1 对应；
 * - 未命中显式锚点的块在前后已命中块之间线性插值，长图/代码块/公式均不漂移。
 */
internal fun locatePreviewBlockForCursor(
    markdown: String,
    blocks: List<MdBlock>,
    cursorOffset: Int
): PreviewCursorAnchor {
    if (blocks.isEmpty()) return PreviewCursorAnchor(0, 0f, false)
    val len = markdown.length
    val safeCursor = cursorOffset.coerceIn(0, len)
    if (safeCursor <= 0 || len == 0) return PreviewCursorAnchor(0, 0f, false)
    if (markdown.substring(safeCursor).isBlank()) {
        return PreviewCursorAnchor(blocks.lastIndex, 1f, true)
    }

    val starts = IntArray(blocks.size) { -1 }
    var scanPos = 0
    for (i in blocks.indices) {
        val hit = findFirstProbe(markdown, extractBlockProbes(blocks[i]), scanPos)
        if (hit != null) {
            val lineStart = markdown.lastIndexOf('\n', hit.first).let { if (it < 0) 0 else it + 1 }
            starts[i] = lineStart
            scanPos = (hit.first + hit.second).coerceIn(scanPos, len)
        }
    }
    fillMissingBlockStarts(starts, len)

    var targetIdx = 0
    for (i in starts.indices) {
        if (starts[i] <= safeCursor) targetIdx = i else break
    }
    val blockStart = starts[targetIdx]
    val blockEnd = if (targetIdx < blocks.lastIndex) {
        starts[targetIdx + 1].coerceAtLeast(blockStart + 1)
    } else {
        len.coerceAtLeast(blockStart + 1)
    }
    val targetBlock = blocks[targetIdx]
    val useIntra = targetBlock is MdBlock.ParagraphBlock || targetBlock is MdBlock.CodeBlock
    val intra = if (useIntra) {
        ((safeCursor - blockStart).toFloat() / (blockEnd - blockStart).coerceAtLeast(1)).coerceIn(0f, 0.92f)
    } else {
        0f
    }
    return PreviewCursorAnchor(targetIdx, intra, false)
}

/** 计算让目标预览块舒适落入黄金阅读区（视口约 28% 处）所需的滚动像素。 */
internal fun computePreviewFocusScrollY(
    blockTop: Int,
    blockBottom: Int,
    anchor: PreviewCursorAnchor,
    viewportHeight: Int,
    maxScroll: Int
): Int {
    val safeMax = maxScroll.coerceAtLeast(0)
    if (safeMax == 0) return 0
    if (anchor.atEnd) return safeMax
    val blockH = (blockBottom - blockTop).coerceAtLeast(0)
    val focalY = blockTop + (blockH * anchor.intraFraction).roundToInt()
    val leadOffset = if (viewportHeight > 0) (viewportHeight * 0.28f).roundToInt() else 0
    return (focalY - leadOffset).coerceIn(0, safeMax)
}

private fun fillMissingBlockStarts(starts: IntArray, totalLen: Int) {
    var i = 0
    while (i < starts.size) {
        if (starts[i] >= 0) {
            i++
            continue
        }
        val prevVal = if (i > 0) starts[i - 1] else 0
        var nextIdx = i + 1
        while (nextIdx < starts.size && starts[nextIdx] < 0) nextIdx++
        val nextVal = if (nextIdx < starts.size) starts[nextIdx] else totalLen
        val gap = (nextIdx - i + 1).coerceAtLeast(1)
        for (k in i until nextIdx) {
            val step = k - i + 1
            starts[k] = prevVal + ((nextVal - prevVal) * step) / gap
        }
        i = nextIdx
    }
}

private fun findFirstProbe(markdown: String, probes: List<String>, startIndex: Int): Pair<Int, Int>? {
    if (startIndex >= markdown.length) return null
    for (probe in probes) {
        if (probe.isEmpty()) continue
        val idx = markdown.indexOf(probe, startIndex = startIndex)
        if (idx >= 0) return idx to probe.length
    }
    return null
}

private fun extractBlockProbes(block: MdBlock): List<String> = when (block) {
    is MdBlock.HeadingBlock -> extractInlineProbes(block.inlines)
    is MdBlock.ParagraphBlock -> extractInlineProbes(block.inlines)
    is MdBlock.ListEntry -> buildList {
        addAll(extractInlineProbes(block.inlines))
        block.mediaBlocks.firstOrNull()?.let { addAll(extractBlockProbes(it)) }
        block.children.firstOrNull()?.let { addAll(extractBlockProbes(it)) }
    }
    is MdBlock.ImageBlock -> buildList {
        if (block.src.isNotBlank()) {
            add(block.src)
            val decoded = runCatching { URLDecoder.decode(block.src, "UTF-8") }.getOrNull()
            if (!decoded.isNullOrBlank() && decoded != block.src) add(decoded)
            val base = block.src.substringAfterLast('/')
            if (base.isNotBlank() && base != block.src) add(base)
        }
        if (block.alt.isNotBlank()) add(block.alt.take(18))
    }
    is MdBlock.AudioBlock -> buildList {
        if (block.src.isNotBlank()) {
            add(block.src)
            add(block.src.substringAfterLast('/'))
        }
    }
    is MdBlock.CodeBlock -> buildList {
        val firstLine = block.code.lineSequence().map { it.trim() }.firstOrNull { it.isNotEmpty() }
        if (!firstLine.isNullOrEmpty()) add(firstLine.take(24))
        add("```")
    }
    is MdBlock.MathBlock -> buildList {
        val firstLine = block.latex.lineSequence().map { it.trim() }.firstOrNull { it.isNotEmpty() }
        if (!firstLine.isNullOrEmpty()) add(firstLine.take(20))
        add("$$")
    }
    is MdBlock.QuoteBlock -> buildList {
        block.alertType?.let { add("[!$it]") }
        block.children.firstOrNull()?.let { addAll(extractBlockProbes(it)) }
    }
    is MdBlock.TableData -> buildList {
        block.headers.firstOrNull { it.inlines.isNotEmpty() }?.let { addAll(extractInlineProbes(it.inlines)) }
        block.rows.firstOrNull()?.firstOrNull { it.inlines.isNotEmpty() }?.let { addAll(extractInlineProbes(it.inlines)) }
    }
    MdBlock.HorizontalRule -> listOf("---", "***", "___")
}

private fun extractInlineProbes(inlines: List<MdInline>): List<String> = buildList {
    for (item in inlines) {
        when (item) {
            is MdInline.TextRun -> {
                val firstLine = item.text.lineSequence().map { it.trim() }.firstOrNull { it.isNotEmpty() } ?: continue
                add(firstLine.take(18))
                if (firstLine.length > 6) add(firstLine.take(6))
                WORD_CHUNK_REGEX.find(firstLine)?.value?.let(::add)
                if (size >= 3) return@buildList
            }
            is MdInline.InlineMath -> {
                val clean = item.latex.trim()
                if (clean.isNotEmpty()) {
                    add(clean.take(16))
                    return@buildList
                }
            }
        }
    }
}
