package com.suji.notes.ui.editor

import org.commonmark.ext.gfm.strikethrough.Strikethrough
import org.commonmark.ext.gfm.strikethrough.StrikethroughExtension
import org.commonmark.ext.gfm.tables.TableBlock
import org.commonmark.ext.gfm.tables.TableBody
import org.commonmark.ext.gfm.tables.TableCell
import org.commonmark.ext.gfm.tables.TableHead
import org.commonmark.ext.gfm.tables.TableRow
import org.commonmark.ext.gfm.tables.TablesExtension
import org.commonmark.ext.task.list.items.TaskListItemMarker
import org.commonmark.ext.task.list.items.TaskListItemsExtension
import org.commonmark.node.BlockQuote
import org.commonmark.node.BulletList
import org.commonmark.node.Code
import org.commonmark.node.Emphasis
import org.commonmark.node.FencedCodeBlock
import org.commonmark.node.HardLineBreak
import org.commonmark.node.Heading
import org.commonmark.node.HtmlBlock
import org.commonmark.node.HtmlInline
import org.commonmark.node.Image
import org.commonmark.node.IndentedCodeBlock
import org.commonmark.node.Link
import org.commonmark.node.ListItem
import org.commonmark.node.Node
import org.commonmark.node.OrderedList
import org.commonmark.node.Paragraph
import org.commonmark.node.SoftLineBreak
import org.commonmark.node.StrongEmphasis
import org.commonmark.node.Text
import org.commonmark.node.ThematicBreak
import org.commonmark.parser.Parser
import java.net.URLDecoder
import kotlin.math.roundToInt

enum class TableAlign { LEFT, CENTER, RIGHT }

data class TableCellData(
    val inlines: List<MdInline>,
    val alignment: TableAlign = TableAlign.LEFT
)

sealed interface MdInline {
    data class TextRun(
        val text: String,
        val bold: Boolean = false,
        val italic: Boolean = false,
        val strike: Boolean = false,
        val underline: Boolean = false,
        val highlight: Boolean = false,
        val code: Boolean = false,
        val linkUrl: String? = null
    ) : MdInline

    data class InlineMath(val latex: String) : MdInline
}

sealed interface MdBlock {
    data class HeadingBlock(val level: Int, val inlines: List<MdInline>, val slug: String = "") : MdBlock
    data class ParagraphBlock(val inlines: List<MdInline>) : MdBlock
    data class MathBlock(val latex: String) : MdBlock
    data class CodeBlock(val language: String, val code: String) : MdBlock
    data class QuoteBlock(val alertType: String?, val children: List<MdBlock>) : MdBlock
    data class ListEntry(
        val ordered: Boolean,
        val index: Int,
        val isTask: Boolean,
        val checked: Boolean,
        val taskOrdinal: Int,
        val inlines: List<MdInline>,
        val mediaBlocks: List<MdBlock> = emptyList(),
        val children: List<MdBlock> = emptyList()
    ) : MdBlock

    data class ImageBlock(
        val src: String,
        val alt: String,
        val widthPercent: Int?,
        val occurrenceIndex: Int
    ) : MdBlock

    data class AudioBlock(val src: String) : MdBlock
    data class TableData(
        val headers: List<TableCellData>,
        val rows: List<List<TableCellData>>
    ) : MdBlock

    data object HorizontalRule : MdBlock
}

/**
 * 1:1 复刻 v3.2.2 Markdown + GFM + LaTeX（`$...$` & `$$...$$`）+ 嵌套列表 + 富文本表格 + 安全 HTML 渲染解析器：
 * - 在 CommonMark 之前同时提取块级 `$$...$$` 与行内 `$...$`（跳过代码块与行内代码），彻底避免 `_`/`*`/`\{` 被斜体或转义破坏；
 * - 递归解析嵌套列表与多块列表项（子列表、引用、代码块、表格不再被丢弃）；
 * - 完整支持 `<mark>`、`<u>`、`<audio><source>`、裸 `https://` 自动链接、`style="width: ...%"`、小数百分比与 URL 解码路径匹配。
 */
object SujiMarkdownParser {
    private val parser: Parser = Parser.builder()
        .extensions(
            listOf(
                TablesExtension.create(),
                StrikethroughExtension.create(),
                TaskListItemsExtension.create()
            )
        )
        .build()

    private val HTML_IMG_RE = Regex("<img\\b([^>]*)/?>", RegexOption.IGNORE_CASE)
    private val HTML_AUDIO_RE = Regex("<audio\\b([^>]*)>([\\s\\S]*?)</audio>|<audio\\b([^>]*)/?>", RegexOption.IGNORE_CASE)
    private val HTML_SOURCE_RE = Regex("<source\\b([^>]*)/?>", RegexOption.IGNORE_CASE)
    private val HTML_MEDIA_ANY_RE = Regex(
        "<img\\b([^>]*)/?>|<audio\\b[^>]*>(?:[\\s\\S]*?</audio>)?",
        RegexOption.IGNORE_CASE
    )
    private val ATTR_RE = Regex("""([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?""")
    private val STYLE_WIDTH_RE = Regex("""width\s*:\s*([0-9]+(?:\.[0-9]+)?)\s*%""", RegexOption.IGNORE_CASE)
    private val INLINE_MATH_TOKEN_RE = Regex("""SUJIINLINEMATHTOKEN(\d+)END""")
    private val BARE_URL_RE = Regex("""https?://[^\s<>()\[\]"']+""")

    fun parse(markdown: String, renderHtml: Boolean = true): List<MdBlock> {
        if (markdown.isBlank()) return emptyList()

        // 1. 先提取块级 $$...$$ 与行内 $...$（避开围栏代码与反引号行内代码），彻底保护 LaTeX 不受 CommonMark 转义/斜体破坏
        val mathBlocks = mutableMapOf<String, String>()
        val inlineMaths = mutableMapOf<Int, String>()
        val afterBlocks = extractDisplayMathBlocks(markdown, mathBlocks)
        val preprocessed = extractInlineMathTokens(afterBlocks, inlineMaths)

        val doc = parser.parse(preprocessed)
        val out = mutableListOf<MdBlock>()
        val imgCounts = mutableMapOf<String, Int>()
        var taskCounter = 0

        fun nextImgOcc(src: String): Int {
            val key = normalizeMediaSrcKey(src)
            val c = imgCounts[key] ?: 0
            imgCounts[key] = c + 1
            return c
        }

        fun emitTextWithMathAndLinks(
            text: String,
            bold: Boolean,
            italic: Boolean,
            strike: Boolean,
            underline: Boolean,
            highlight: Boolean,
            link: String?,
            target: MutableList<MdInline>
        ) {
            if (text.isEmpty()) return
            var cursor = 0
            for (m in INLINE_MATH_TOKEN_RE.findAll(text)) {
                if (m.range.first > cursor) {
                    emitAutoLinkedText(
                        text.substring(cursor, m.range.first),
                        bold, italic, strike, underline, highlight, link, target
                    )
                }
                val id = m.groupValues[1].toIntOrNull()
                val tex = id?.let { inlineMaths[it] }
                if (tex != null) {
                    target.add(MdInline.InlineMath(tex))
                } else {
                    emitAutoLinkedText(m.value, bold, italic, strike, underline, highlight, link, target)
                }
                cursor = m.range.last + 1
            }
            if (cursor < text.length) {
                emitAutoLinkedText(
                    text.substring(cursor),
                    bold, italic, strike, underline, highlight, link, target
                )
            }
        }

        fun collectRichInlines(parent: Node): List<MdInline> {
            val res = mutableListOf<MdInline>()
            var htmlUnderline = false
            var htmlHighlight = false
            var htmlBold = false
            var htmlItalic = false
            var htmlStrike = false

            fun walk(n: Node, bold: Boolean, italic: Boolean, strike: Boolean, link: String?) {
                var c = n.firstChild
                while (c != null) {
                    when (c) {
                        is TaskListItemMarker -> Unit
                        is HtmlInline -> {
                            val lit = c.literal.trim()
                            if (lit.equals("<br>", true) || lit.equals("<br/>", true) || lit.equals("<br />", true)) {
                                res.add(MdInline.TextRun("\n", bold || htmlBold, italic || htmlItalic, strike || htmlStrike, htmlUnderline, htmlHighlight, false, link))
                            } else if (renderHtml) {
                                when (lit.lowercase()) {
                                    "<u>" -> htmlUnderline = true
                                    "</u>" -> htmlUnderline = false
                                    "<mark>" -> htmlHighlight = true
                                    "</mark>" -> htmlHighlight = false
                                    "<b>", "<strong>" -> htmlBold = true
                                    "</b>", "</strong>" -> htmlBold = false
                                    "<i>", "<em>" -> htmlItalic = true
                                    "</i>", "</em>" -> htmlItalic = false
                                    "<s>", "<del>" -> htmlStrike = true
                                    "</s>", "</del>" -> htmlStrike = false
                                }
                            }
                        }
                        is Text -> emitTextWithMathAndLinks(
                            c.literal,
                            bold || htmlBold,
                            italic || htmlItalic,
                            strike || htmlStrike,
                            htmlUnderline,
                            htmlHighlight,
                            link,
                            res
                        )
                        is Code -> res.add(
                            MdInline.TextRun(
                                c.literal,
                                bold = bold || htmlBold,
                                italic = italic || htmlItalic,
                                strike = strike || htmlStrike,
                                underline = htmlUnderline,
                                highlight = htmlHighlight,
                                code = true,
                                linkUrl = link
                            )
                        )
                        is StrongEmphasis -> walk(c, true, italic, strike, link)
                        is Emphasis -> walk(c, bold, true, strike, link)
                        is Strikethrough -> walk(c, bold, italic, true, link)
                        is Link -> walk(c, bold, italic, strike, c.destination)
                        is SoftLineBreak -> res.add(MdInline.TextRun(" ", bold || htmlBold, italic || htmlItalic, strike || htmlStrike, htmlUnderline, htmlHighlight, false, link))
                        is HardLineBreak -> res.add(MdInline.TextRun("\n", bold || htmlBold, italic || htmlItalic, strike || htmlStrike, htmlUnderline, htmlHighlight, false, link))
                        else -> walk(c, bold, italic, strike, link)
                    }
                    c = c.next
                }
            }
            walk(parent, bold = false, italic = false, strike = false, link = null)
            return res
        }

        fun emitParagraphWithMedia(para: Paragraph, target: MutableList<MdBlock>) {
            val raw = extractPlainRaw(para).trim()
            if (mathBlocks.containsKey(raw)) {
                target.add(MdBlock.MathBlock(mathBlocks[raw]!!))
                return
            }

            val pendingInlines = mutableListOf<MdInline>()
            var htmlUnderline = false
            var htmlHighlight = false
            var htmlBold = false
            var htmlItalic = false
            var htmlStrike = false
            var insideHtmlAudio = false
            var audioEmittedInTag = false

            fun flushInlines() {
                val hasContent = pendingInlines.any { item ->
                    when (item) {
                        is MdInline.InlineMath -> true
                        is MdInline.TextRun -> item.text.isNotBlank()
                    }
                }
                if (hasContent) {
                    target.add(MdBlock.ParagraphBlock(pendingInlines.toList()))
                }
                pendingInlines.clear()
            }

            fun walkPara(n: Node, bold: Boolean, italic: Boolean, strike: Boolean, link: String?) {
                var c = n.firstChild
                while (c != null) {
                    when (c) {
                        is TaskListItemMarker -> Unit
                        is Image -> {
                            val src = c.destination?.trim().orEmpty()
                            if (src.isNotBlank()) {
                                flushInlines()
                                target.add(MdBlock.ImageBlock(src, extractPlainRaw(c), null, nextImgOcc(src)))
                            }
                        }
                        is HtmlInline -> {
                            val lit = c.literal.trim()
                            val extracted = mutableListOf<MdBlock>()
                            extractHtmlMedia(lit, ::nextImgOcc, extracted)
                            if (extracted.isNotEmpty()) {
                                flushInlines()
                                target.addAll(extracted)
                                if (lit.startsWith("<audio", ignoreCase = true) && !lit.contains("</audio>", ignoreCase = true)) {
                                    insideHtmlAudio = true
                                    audioEmittedInTag = true
                                }
                            } else if (lit.startsWith("<audio", ignoreCase = true)) {
                                insideHtmlAudio = true
                                audioEmittedInTag = false
                            } else if (lit.equals("</audio>", ignoreCase = true)) {
                                insideHtmlAudio = false
                                audioEmittedInTag = false
                            } else if (insideHtmlAudio && !audioEmittedInTag && lit.startsWith("<source", ignoreCase = true)) {
                                val sm = HTML_SOURCE_RE.find(lit)
                                if (sm != null) {
                                    val sAttrs = parseAttrs(sm.groupValues[1])
                                    val src = (sAttrs["data-floral-src"] ?: sAttrs["src"])?.trim().orEmpty()
                                    if (src.isNotBlank()) {
                                        flushInlines()
                                        target.add(MdBlock.AudioBlock(src))
                                        audioEmittedInTag = true
                                    }
                                }
                            } else if (lit.equals("<br>", true) || lit.equals("<br/>", true) || lit.equals("<br />", true)) {
                                pendingInlines.add(MdInline.TextRun("\n", bold || htmlBold, italic || htmlItalic, strike || htmlStrike, htmlUnderline, htmlHighlight, false, link))
                            } else if (renderHtml) {
                                when (lit.lowercase()) {
                                    "<u>" -> htmlUnderline = true
                                    "</u>" -> htmlUnderline = false
                                    "<mark>" -> htmlHighlight = true
                                    "</mark>" -> htmlHighlight = false
                                    "<b>", "<strong>" -> htmlBold = true
                                    "</b>", "</strong>" -> htmlBold = false
                                    "<i>", "<em>" -> htmlItalic = true
                                    "</i>", "</em>" -> htmlItalic = false
                                    "<s>", "<del>" -> htmlStrike = true
                                    "</s>", "</del>" -> htmlStrike = false
                                }
                            }
                        }
                        is Text -> emitTextWithMathAndLinks(
                            c.literal,
                            bold || htmlBold,
                            italic || htmlItalic,
                            strike || htmlStrike,
                            htmlUnderline,
                            htmlHighlight,
                            link,
                            pendingInlines
                        )
                        is Code -> pendingInlines.add(
                            MdInline.TextRun(
                                c.literal,
                                bold = bold || htmlBold,
                                italic = italic || htmlItalic,
                                strike = strike || htmlStrike,
                                underline = htmlUnderline,
                                highlight = htmlHighlight,
                                code = true,
                                linkUrl = link
                            )
                        )
                        is StrongEmphasis -> walkPara(c, true, italic, strike, link)
                        is Emphasis -> walkPara(c, bold, true, strike, link)
                        is Strikethrough -> walkPara(c, bold, italic, true, link)
                        is Link -> walkPara(c, bold, italic, strike, c.destination)
                        is SoftLineBreak -> pendingInlines.add(MdInline.TextRun("\n", bold || htmlBold, italic || htmlItalic, strike || htmlStrike, htmlUnderline, htmlHighlight, false, link))
                        is HardLineBreak -> pendingInlines.add(MdInline.TextRun("\n", bold || htmlBold, italic || htmlItalic, strike || htmlStrike, htmlUnderline, htmlHighlight, false, link))
                        else -> walkPara(c, bold, italic, strike, link)
                    }
                    c = c.next
                }
            }

            walkPara(para, bold = false, italic = false, strike = false, link = null)
            flushInlines()
        }

        fun extractTable(table: TableBlock): MdBlock.TableData {
            val headers = mutableListOf<TableCellData>()
            val rows = mutableListOf<List<TableCellData>>()
            var section = table.firstChild
            while (section != null) {
                var row = section.firstChild
                while (row != null) {
                    if (row is TableRow) {
                        val cells = mutableListOf<TableCellData>()
                        var cell = row.firstChild
                        while (cell != null) {
                            if (cell is TableCell) {
                                val align = when (cell.alignment) {
                                    TableCell.Alignment.CENTER -> TableAlign.CENTER
                                    TableCell.Alignment.RIGHT -> TableAlign.RIGHT
                                    else -> TableAlign.LEFT
                                }
                                cells.add(TableCellData(collectRichInlines(cell), align))
                            }
                            cell = cell.next
                        }
                        if (section is TableHead && headers.isEmpty()) {
                            headers.addAll(cells)
                        } else if (section is TableBody) {
                            rows.add(cells)
                        }
                    }
                    row = row.next
                }
                section = section.next
            }
            return MdBlock.TableData(headers, rows)
        }

        lateinit var visitBlock: (Node, MutableList<MdBlock>) -> Unit

        fun collectListItemAll(item: ListItem): Triple<List<MdInline>, List<MdBlock>, List<MdBlock>> {
            val inlines = mutableListOf<MdInline>()
            val media = mutableListOf<MdBlock>()
            val childBlocks = mutableListOf<MdBlock>()
            var firstParaSeen = false

            var c = item.firstChild
            while (c != null) {
                when (c) {
                    is Paragraph -> {
                        val tempBlocks = mutableListOf<MdBlock>()
                        emitParagraphWithMedia(c, tempBlocks)
                        for (b in tempBlocks) {
                            when {
                                !firstParaSeen && b is MdBlock.ParagraphBlock -> {
                                    inlines.addAll(b.inlines)
                                    firstParaSeen = true
                                }
                                b is MdBlock.ImageBlock || b is MdBlock.AudioBlock -> media.add(b)
                                else -> childBlocks.add(b)
                            }
                        }
                    }
                    is HtmlBlock -> {
                        val extracted = mutableListOf<MdBlock>()
                        emitHtmlBlockWithMediaAndText(c.literal.trim(), ::nextImgOcc, extracted)
                        extracted.forEach { b ->
                            if (b is MdBlock.ImageBlock || b is MdBlock.AudioBlock) media.add(b)
                            else childBlocks.add(b)
                        }
                    }
                    else -> {
                        // 递归解析嵌套列表、代码块、引用块、表格、分割线！
                        visitBlock(c, childBlocks)
                    }
                }
                c = c.next
            }
            return Triple(inlines, media, childBlocks)
        }

        visitBlock = { node, target ->
            when (node) {
                is Heading -> {
                    val inlines = collectRichInlines(node)
                    val slug = slugifyHeading(extractPlainRaw(node))
                    target.add(MdBlock.HeadingBlock(node.level.coerceIn(1, 6), inlines, slug))
                }
                is Paragraph -> {
                    emitParagraphWithMedia(node, target)
                }
                is FencedCodeBlock -> {
                    val lang = node.info?.trim().orEmpty()
                    if (lang.equals("math", true) || lang.equals("latex", true) || lang.equals("katex", true)) {
                        target.add(MdBlock.MathBlock(node.literal.trim()))
                    } else {
                        target.add(MdBlock.CodeBlock(lang, node.literal.trimEnd('\n')))
                    }
                }
                is IndentedCodeBlock -> {
                    target.add(MdBlock.CodeBlock("", node.literal.trimEnd('\n')))
                }
                is BlockQuote -> {
                    val children = mutableListOf<MdBlock>()
                    var child = node.firstChild
                    while (child != null) {
                        visitBlock(child, children)
                        child = child.next
                    }
                    var alertType: String? = null
                    val firstPara = children.firstOrNull() as? MdBlock.ParagraphBlock
                    val firstRun = firstPara?.inlines?.firstOrNull() as? MdInline.TextRun
                    if (firstRun != null) {
                        val m = Regex("""^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)]\s*""", RegexOption.IGNORE_CASE)
                            .find(firstRun.text)
                        if (m != null) {
                            alertType = m.groupValues[1].uppercase()
                            val stripped = firstRun.text.removeRange(m.range).trimStart()
                            val updatedInlines = firstPara.inlines.toMutableList()
                            if (stripped.isEmpty()) {
                                updatedInlines.removeAt(0)
                                // 同步剥离 `[!TYPE]` 后的首行软换行，彻底消除 Callout 顶部多余空行
                                while (updatedInlines.isNotEmpty()) {
                                    val head = updatedInlines.first() as? MdInline.TextRun ?: break
                                    if (head.text.isBlank()) {
                                        updatedInlines.removeAt(0)
                                    } else {
                                        val cleaned = head.text.trimStart('\n', '\r')
                                        if (cleaned != head.text) updatedInlines[0] = head.copy(text = cleaned)
                                        break
                                    }
                                }
                            } else {
                                updatedInlines[0] = firstRun.copy(text = stripped)
                            }
                            if (updatedInlines.isEmpty()) children.removeAt(0)
                            else children[0] = MdBlock.ParagraphBlock(updatedInlines)
                        }
                    }
                    target.add(MdBlock.QuoteBlock(alertType, children))
                }
                is BulletList -> {
                    var item = node.firstChild
                    while (item != null) {
                        if (item is ListItem) {
                            val marker = findTaskMarker(item)
                            val ordinal = if (marker != null) taskCounter++ else -1
                            val (inlines, media, children) = collectListItemAll(item)
                            target.add(
                                MdBlock.ListEntry(
                                    ordered = false,
                                    index = 0,
                                    isTask = marker != null,
                                    checked = marker?.isChecked == true,
                                    taskOrdinal = ordinal,
                                    inlines = inlines,
                                    mediaBlocks = media,
                                    children = children
                                )
                            )
                        }
                        item = item.next
                    }
                }
                is OrderedList -> {
                    var idx = node.markerStartNumber ?: 1
                    var item = node.firstChild
                    while (item != null) {
                        if (item is ListItem) {
                            val marker = findTaskMarker(item)
                            val ordinal = if (marker != null) taskCounter++ else -1
                            val (inlines, media, children) = collectListItemAll(item)
                            target.add(
                                MdBlock.ListEntry(
                                    ordered = true,
                                    index = idx++,
                                    isTask = marker != null,
                                    checked = marker?.isChecked == true,
                                    taskOrdinal = ordinal,
                                    inlines = inlines,
                                    mediaBlocks = media,
                                    children = children
                                )
                            )
                        }
                        item = item.next
                    }
                }
                is TableBlock -> {
                    target.add(extractTable(node))
                }
                is ThematicBreak -> {
                    target.add(MdBlock.HorizontalRule)
                }
                is HtmlBlock -> {
                    val lit = node.literal.trim()
                    if (mathBlocks.containsKey(lit)) {
                        target.add(MdBlock.MathBlock(mathBlocks[lit]!!))
                    } else {
                        emitHtmlBlockWithMediaAndText(lit, ::nextImgOcc, target)
                    }
                }
            }
        }

        var child = doc.firstChild
        while (child != null) {
            visitBlock(child, out)
            child = child.next
        }
        return out
    }

    private fun emitAutoLinkedText(
        text: String,
        bold: Boolean,
        italic: Boolean,
        strike: Boolean,
        underline: Boolean,
        highlight: Boolean,
        existingLink: String?,
        target: MutableList<MdInline>
    ) {
        if (text.isEmpty()) return
        if (existingLink != null || !text.contains("http")) {
            target.add(MdInline.TextRun(text, bold, italic, strike, underline, highlight, false, existingLink))
            return
        }
        var cursor = 0
        for (m in BARE_URL_RE.findAll(text)) {
            if (m.range.first > cursor) {
                target.add(MdInline.TextRun(text.substring(cursor, m.range.first), bold, italic, strike, underline, highlight, false, null))
            }
            var url = m.value
            val trimmedSuffix = StringBuilder()
            while (url.isNotEmpty() && url.last() in charArrayOf('.', ',', ';', ':', '!', '?', ')', ']', '。', '，', '；', '！', '？')) {
                trimmedSuffix.insert(0, url.last())
                url = url.dropLast(1)
            }
            if (url.isNotEmpty()) {
                target.add(MdInline.TextRun(url, bold, italic, strike, underline, highlight, false, url))
            }
            if (trimmedSuffix.isNotEmpty()) {
                target.add(MdInline.TextRun(trimmedSuffix.toString(), bold, italic, strike, underline, highlight, false, null))
            }
            cursor = m.range.last + 1
        }
        if (cursor < text.length) {
            target.add(MdInline.TextRun(text.substring(cursor), bold, italic, strike, underline, highlight, false, null))
        }
    }

    private fun emitHtmlBlockWithMediaAndText(
        html: String,
        nextImgOcc: (String) -> Int,
        target: MutableList<MdBlock>
    ) {
        var cursor = 0
        var matchedAny = false
        for (m in HTML_MEDIA_ANY_RE.findAll(html)) {
            matchedAny = true
            if (m.range.first > cursor) {
                val before = stripHtmlTags(html.substring(cursor, m.range.first))
                if (before.isNotBlank()) {
                    target.add(MdBlock.ParagraphBlock(listOf(MdInline.TextRun(before))))
                }
            }
            extractHtmlMedia(m.value, nextImgOcc, target)
            cursor = m.range.last + 1
        }
        if (cursor < html.length) {
            val tail = stripHtmlTags(html.substring(cursor))
            if (tail.isNotBlank()) {
                target.add(MdBlock.ParagraphBlock(listOf(MdInline.TextRun(tail))))
            }
        } else if (!matchedAny) {
            val plain = stripHtmlTags(html)
            if (plain.isNotBlank()) {
                target.add(MdBlock.ParagraphBlock(listOf(MdInline.TextRun(plain))))
            }
        }
    }

    private fun stripHtmlTags(raw: String): String =
        raw.replace(Regex("<br\\s*/?>", RegexOption.IGNORE_CASE), "\n")
            .replace(Regex("<[^>]+>"), "")
            .replace("&nbsp;", " ")
            .replace("&amp;", "&")
            .replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace("&quot;", "\"")
            .replace("&#39;", "'")
            .trim()

    private fun extractDisplayMathBlocks(markdown: String, outMap: MutableMap<String, String>): String {
        val lines = markdown.split("\n")
        val sb = StringBuilder()
        var inFence: Char? = null
        var inMath = false
        val mathBuf = StringBuilder()
        var idx = 0

        for (i in lines.indices) {
            val line = lines[i]
            val trimmed = line.trim()
            if (!inMath) {
                val fence = Regex("^\\s*(```+|~~~+)").find(line)
                if (fence != null) {
                    val ch = fence.groupValues[1][0]
                    inFence = if (inFence == null) ch else if (inFence == ch) null else inFence
                    sb.append(line).append('\n')
                    continue
                }
            }
            if (inFence != null) {
                sb.append(line).append('\n')
                continue
            }

            if (!inMath && trimmed.startsWith("$$") && trimmed.endsWith("$$") && trimmed.length > 4) {
                val inner = trimmed.substring(2, trimmed.length - 2).trim()
                val token = "SUJIMATHBLOCKTOKEN${idx++}END"
                outMap[token] = inner
                sb.append('\n').append(token).append("\n\n")
                continue
            }

            if (trimmed == "$$") {
                if (!inMath) {
                    inMath = true
                    mathBuf.clear()
                } else {
                    inMath = false
                    val token = "SUJIMATHBLOCKTOKEN${idx++}END"
                    outMap[token] = mathBuf.toString().trim()
                    sb.append('\n').append(token).append("\n\n")
                }
                continue
            }

            if (inMath) {
                if (mathBuf.isNotEmpty()) mathBuf.append('\n')
                mathBuf.append(line)
            } else {
                sb.append(line).append('\n')
            }
        }

        if (inMath && mathBuf.isNotEmpty()) {
            sb.append("$$\n").append(mathBuf)
        }
        return sb.toString()
    }

    /**
     * 在 CommonMark 解析前保护行内 `$...$` 数学公式，避免 `_` / `*` / `\{` 被拆成斜体或去转义；
     * 严格跳过围栏代码块与反引号行内代码。
     */
    private fun extractInlineMathTokens(markdown: String, outMap: MutableMap<Int, String>): String {
        if (!markdown.contains('$')) return markdown
        val lines = markdown.split("\n")
        val sb = StringBuilder(markdown.length)
        var inFence: Char? = null
        var nextId = 0

        for (li in lines.indices) {
            val line = lines[li]
            val fence = Regex("^\\s*(```+|~~~+)").find(line)
            if (fence != null) {
                val ch = fence.groupValues[1][0]
                inFence = if (inFence == null) ch else if (inFence == ch) null else inFence
                sb.append(line)
                if (li < lines.lastIndex) sb.append('\n')
                continue
            }
            if (inFence != null || !line.contains('$')) {
                sb.append(line)
                if (li < lines.lastIndex) sb.append('\n')
                continue
            }

            // 逐字符扫描：跳过 `code` 行内代码与转义 `\$`
            var i = 0
            val len = line.length
            while (i < len) {
                val ch = line[i]
                if (ch == '`') {
                    var tickCount = 0
                    while (i + tickCount < len && line[i + tickCount] == '`') tickCount++
                    val closeIdx = line.indexOf("`".repeat(tickCount), i + tickCount)
                    if (closeIdx >= 0) {
                        sb.append(line, i, closeIdx + tickCount)
                        i = closeIdx + tickCount
                    } else {
                        sb.append(line, i, i + tickCount)
                        i += tickCount
                    }
                    continue
                }
                if (ch == '\\' && i + 1 < len && line[i + 1] == '$') {
                    sb.append(line, i, i + 2)
                    i += 2
                    continue
                }
                if (ch == '$' && (i + 1 >= len || line[i + 1] != '$')) {
                    // 寻找同行闭合的未转义单 `$`
                    var j = i + 1
                    var found = -1
                    while (j < len) {
                        if (line[j] == '\\') {
                            j += 2
                            continue
                        }
                        if (line[j] == '$' && (j + 1 >= len || line[j + 1] != '$')) {
                            found = j
                            break
                        }
                        j++
                    }
                    if (found > i + 1) {
                        val expr = line.substring(i + 1, found)
                        // 避免误伤纯货币表达（如 `$100 and $200`：首尾不能全是空白且不能以空白开头+数字货币模式）
                        val trimmedExpr = expr.trim()
                        val looksLikePricePair = expr.first() == ' ' || expr.last() == ' '
                        if (trimmedExpr.isNotEmpty() && !looksLikePricePair) {
                            val id = nextId++
                            outMap[id] = trimmedExpr
                            sb.append("SUJIINLINEMATHTOKEN").append(id).append("END")
                            i = found + 1
                            continue
                        }
                    }
                }
                sb.append(ch)
                i++
            }
            if (li < lines.lastIndex) sb.append('\n')
        }
        return sb.toString()
    }

    private fun extractPlainRaw(node: Node): String {
        val sb = StringBuilder()
        var c = node.firstChild
        while (c != null) {
            when (c) {
                is Text -> sb.append(c.literal)
                is Code -> sb.append(c.literal)
                is SoftLineBreak, is HardLineBreak -> sb.append('\n')
                else -> sb.append(extractPlainRaw(c))
            }
            c = c.next
        }
        return sb.toString()
    }

    private fun extractHtmlMedia(html: String, nextImgOcc: (String) -> Int, target: MutableList<MdBlock>) {
        for (m in HTML_IMG_RE.findAll(html)) {
            val attrs = parseAttrs(m.groupValues[1])
            val src = (attrs["data-floral-image"] ?: attrs["data-floral-src"] ?: attrs["src"])?.trim().orEmpty()
            if (src.isNotBlank()) {
                val alt = attrs["alt"].orEmpty()
                val rawWidth = attrs["width"]?.trim()?.removeSuffix("%")?.toDoubleOrNull()
                    ?: attrs["style"]?.let { st -> STYLE_WIDTH_RE.find(st)?.groupValues?.get(1)?.toDoubleOrNull() }
                val w = rawWidth?.roundToInt()?.coerceIn(20, 100)
                target.add(MdBlock.ImageBlock(src, alt, w, nextImgOcc(src)))
            }
        }
        for (m in HTML_AUDIO_RE.findAll(html)) {
            val attrStr = m.groupValues[1].ifBlank { m.groupValues[3] }
            val innerHtml = m.groupValues[2]
            val attrs = parseAttrs(attrStr)
            var src = (attrs["data-floral-src"] ?: attrs["src"])?.trim().orEmpty()
            if (src.isBlank() && innerHtml.isNotBlank()) {
                val sm = HTML_SOURCE_RE.find(innerHtml)
                if (sm != null) {
                    val sAttrs = parseAttrs(sm.groupValues[1])
                    src = (sAttrs["data-floral-src"] ?: sAttrs["src"])?.trim().orEmpty()
                }
            }
            if (src.isNotBlank()) {
                target.add(MdBlock.AudioBlock(src))
            }
        }
    }

    private fun parseAttrs(raw: String): Map<String, String> {
        val map = linkedMapOf<String, String>()
        for (m in ATTR_RE.findAll(raw)) {
            val k = m.groupValues[1].lowercase()
            val v = m.groupValues[2].ifEmpty { m.groupValues[3].ifEmpty { m.groupValues[4] } }
            map[k] = v
        }
        return map
    }

    private fun findTaskMarker(item: ListItem): TaskListItemMarker? {
        var c = item.firstChild
        while (c != null) {
            if (c is TaskListItemMarker) return c
            if (c is Paragraph && c.firstChild is TaskListItemMarker) {
                return c.firstChild as TaskListItemMarker
            }
            c = c.next
        }
        return null
    }

    private fun normalizeMediaSrcKey(src: String): String {
        val t = src.trim()
        return if (t.contains('%')) runCatching { URLDecoder.decode(t, "UTF-8") }.getOrDefault(t) else t
    }

    private fun slugifyHeading(raw: String): String =
        raw.trim().lowercase()
            .replace(Regex("""[^\p{L}\p{N}\s-]"""), "")
            .replace(Regex("""\s+"""), "-")

    /** 1:1 复刻任务勾选切换：同时覆盖引用块 `> - [ ]` 与 `1) [ ]` 列表，消除序数错位。 */
    fun toggleTaskCheckbox(markdown: String, taskOrdinal: Int): String {
        val lines = markdown.split("\n").toMutableList()
        var inFence: Char? = null
        var seen = 0
        val taskRe = Regex("""^(\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\]\s*)""")
        for (i in lines.indices) {
            val line = lines[i]
            val fence = Regex("^\\s*(```+|~~~+)").find(line)
            if (fence != null) {
                val ch = fence.groupValues[1][0]
                inFence = if (inFence == null) ch else if (inFence == ch) null else inFence
                continue
            }
            if (inFence != null) continue
            val m = taskRe.find(line) ?: continue
            if (seen == taskOrdinal) {
                val nextMark = if (m.groupValues[2].equals("x", ignoreCase = true)) " " else "x"
                lines[i] = line.replaceRange(m.range, "${m.groupValues[1]}$nextMark${m.groupValues[3]}")
                return lines.joinToString("\n")
            }
            seen++
        }
        return markdown
    }

    /** 1:1 复刻 `imageResize.ts`：区分显式 `width="100%"` 与自适应 `null`（`![alt](src)`），并支持 URL 解码匹配。 */
    fun updateImageWidth(markdown: String, targetSrc: String, occurrence: Int, widthPercent: Int?): String {
        val lines = markdown.split("\n").toMutableList()
        var inFence: Char? = null
        var seen = 0
        val normTarget = normalizeMediaSrcKey(targetSrc)
        val tokenRe = Regex("""!\[([^\]]*)\]\((?:<([^>]+)>|([^)\s]+))(?:\s+"[^"]*")?\)|<img\b[^>]*>""", RegexOption.IGNORE_CASE)

        for (i in lines.indices) {
            val line = lines[i]
            val fence = Regex("^\\s*(```+|~~~+)").find(line)
            if (fence != null) {
                val ch = fence.groupValues[1][0]
                inFence = if (inFence == null) ch else if (inFence == ch) null else inFence
                continue
            }
            if (inFence != null) continue

            for (m in tokenRe.findAll(line)) {
                val raw = m.value
                val isMd = raw.startsWith("![")
                val src = if (isMd) {
                    m.groupValues[2].ifEmpty { m.groupValues[3] }
                } else {
                    val attrs = parseAttrs(raw.removePrefix("<img").removeSuffix("/>").removeSuffix(">"))
                    attrs["data-floral-image"] ?: attrs["data-floral-src"] ?: attrs["src"] ?: ""
                }
                if (normalizeMediaSrcKey(src) == normTarget) {
                    if (seen == occurrence) {
                        val alt = if (isMd) m.groupValues[1] else {
                            parseAttrs(raw)["alt"].orEmpty()
                        }
                        val replacement = if (widthPercent == null) {
                            val effectiveSrc = src.ifBlank { targetSrc }
                            val dest = if (effectiveSrc.any { it.isWhitespace() } || effectiveSrc.contains('(') || effectiveSrc.contains(')')) {
                                "<$effectiveSrc>"
                            } else {
                                effectiveSrc
                            }
                            "![$alt]($dest)"
                        } else {
                            val pct = widthPercent.coerceIn(20, 100)
                            val altAttr = if (alt.isNotBlank()) """ alt="${PlainHtmlCodec.escapeAttr(alt)}"""" else ""
                            val safe = PlainHtmlCodec.escapeAttr(src.ifBlank { targetSrc })
                            """<img src="$safe" data-floral-image="$safe"$altAttr width="$pct%" />"""
                        }
                        lines[i] = line.replaceRange(m.range, replacement)
                        return lines.joinToString("\n")
                    }
                    seen++
                }
            }
        }
        return markdown
    }
}
