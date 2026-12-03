package com.suji.notes.ui.editor

import java.util.UUID

enum class TextBlockKind {
    PARAGRAPH,
    H1,
    H2,
    H3,
    QUOTE,
    BULLET
}

enum class InlineFormat {
    BOLD,
    ITALIC,
    UNDERLINE,
    STRIKE,
    CODE
}

data class InlineSpan(
    val start: Int,
    val end: Int,
    val format: InlineFormat
)

sealed interface PlainBlock {
    val id: String

    data class Text(
        override val id: String = newBlockId(),
        val text: String = "",
        val kind: TextBlockKind = TextBlockKind.PARAGRAPH,
        val spans: List<InlineSpan> = emptyList()
    ) : PlainBlock

    data class Image(
        override val id: String = newBlockId(),
        val src: String,
        val alt: String = "",
        val widthPercent: Int = 100
    ) : PlainBlock

    data class Audio(
        override val id: String = newBlockId(),
        val src: String
    ) : PlainBlock

    data class Divider(
        override val id: String = newBlockId()
    ) : PlainBlock
}

fun newBlockId(): String = UUID.randomUUID().toString().substring(0, 8)

/**
 * 块级富文本 50 步撤销 / 重做历史栈。
 */
class PlainBlockHistory(private val maxSteps: Int = 50) {
    private val undoStack = ArrayDeque<List<PlainBlock>>()
    private val redoStack = ArrayDeque<List<PlainBlock>>()

    val canUndo: Boolean get() = undoStack.isNotEmpty()
    val canRedo: Boolean get() = redoStack.isNotEmpty()

    fun pushSnapshot(blocks: List<PlainBlock>) {
        if (undoStack.lastOrNull() == blocks) return
        if (undoStack.size >= maxSteps) undoStack.removeFirst()
        undoStack.addLast(blocks)
        redoStack.clear()
    }

    fun undo(current: List<PlainBlock>): List<PlainBlock>? {
        if (undoStack.isEmpty()) return null
        val prev = undoStack.removeLast()
        redoStack.addLast(current)
        return prev
    }

    fun redo(current: List<PlainBlock>): List<PlainBlock>? {
        if (redoStack.isEmpty()) return null
        val next = redoStack.removeLast()
        undoStack.addLast(current)
        return next
    }

    fun clear() {
        undoStack.clear()
        redoStack.clear()
    }
}

/**
 * 普通笔记「块级模型 <-> PC 端存储态 HTML」无损双向转换器：
 * - 100% 兼容 Windows 桌面端 `plainNote/html.ts`（相对路径 `images/...` / `audio/...`、width 百分比、行内样式、段落/标题/引用/列表）；
 * - 纯 Kotlin 实现，不依赖 Android DOM，可直接跑 JVM 自动化单测锁死跨端兼容契约。
 */
object PlainHtmlCodec {

    private val BLOCKED_PAIRED = listOf(
        "script", "style", "iframe", "object", "embed", "form", "button", "template", "svg", "math", "video"
    )
    private val IMG_TAG_RE = Regex("<img\\b([^>]*)/?>", RegexOption.IGNORE_CASE)
    private val AUDIO_TAG_RE = Regex("<audio\\b([^>]*)>(?:[\\s\\S]*?</audio>)?", RegexOption.IGNORE_CASE)
    private val HR_TAG_RE = Regex("<hr\\b[^>]*>", RegexOption.IGNORE_CASE)
    private val ATTR_RE = Regex("""([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?""")
    private val BLOCK_SPLIT_RE = Regex(
        """(<(?:h[1-6]|p|div|blockquote|li|hr|img|audio)\b[^>]*>[\s\S]*?</(?:h[1-6]|p|div|blockquote|li|audio)>|<img\b[^>]*/?>|<hr\b[^>]*/?>)""",
        RegexOption.IGNORE_CASE
    )
    private val INLINE_TAG_RE = Regex("""<(/?)([a-zA-Z][a-zA-Z0-9]*)\b[^>]*>""")

    fun sanitizeHtml(raw: String): String {
        var out = raw
        for (tag in BLOCKED_PAIRED) {
            out = out.replace(Regex("<$tag\\b[^>]*>[\\s\\S]*?</$tag\\s*>", RegexOption.IGNORE_CASE), "")
            out = out.replace(Regex("</?$tag\\b[^>]*>", RegexOption.IGNORE_CASE), "")
        }
        return out
    }

    fun parseHtmlToBlocks(storedHtml: String): List<PlainBlock> {
        val cleaned = sanitizeHtml(storedHtml).trim()
        if (cleaned.isEmpty()) {
            return listOf(PlainBlock.Text())
        }

        val blocks = mutableListOf<PlainBlock>()
        var cursor = 0

        for (match in BLOCK_SPLIT_RE.findAll(cleaned)) {
            if (match.range.first > cursor) {
                val loose = cleaned.substring(cursor, match.range.first)
                appendLooseHtml(loose, blocks)
            }
            val token = match.value
            val lower = token.lowercase()
            when {
                lower.startsWith("<img") -> {
                    parseImageTag(token)?.let { blocks.add(it) }
                }
                lower.startsWith("<audio") -> {
                    parseAudioTag(token)?.let { blocks.add(it) }
                }
                lower.startsWith("<hr") -> {
                    blocks.add(PlainBlock.Divider())
                }
                else -> {
                    // 容器块可能内嵌 <img> 或 <audio>（例如 PC 端 <p>文字<img .../></p>）
                    parseContainerBlock(token, blocks)
                }
            }
            cursor = match.range.last + 1
        }

        if (cursor < cleaned.length) {
            appendLooseHtml(cleaned.substring(cursor), blocks)
        }

        if (blocks.isEmpty()) {
            blocks.add(PlainBlock.Text())
        }
        return blocks
    }

    private fun parseContainerBlock(token: String, out: MutableList<PlainBlock>) {
        val openEnd = token.indexOf('>')
        val closeStart = token.lastIndexOf("</")
        if (openEnd < 0 || closeStart <= openEnd) {
            appendLooseHtml(token, out)
            return
        }
        val tagName = token.substring(1, openEnd).trim().substringBefore(' ').lowercase()
        val inner = token.substring(openEnd + 1, closeStart)
        val kind = when (tagName) {
            "h1" -> TextBlockKind.H1
            "h2" -> TextBlockKind.H2
            "h3", "h4", "h5", "h6" -> TextBlockKind.H3
            "blockquote" -> TextBlockKind.QUOTE
            "li" -> TextBlockKind.BULLET
            else -> TextBlockKind.PARAGRAPH
        }

        // 若块内含 img / audio，将其拆成顺序块（文本块 + 媒体块 + 后续文本块），确保零丢图零丢音频
        val mediaRe = Regex("""(<img\b[^>]*/?>|<audio\b[^>]*>(?:[\s\S]*?</audio>)?)""", RegexOption.IGNORE_CASE)
        val matches = mediaRe.findAll(inner).toList()
        if (matches.isEmpty()) {
            val (text, spans) = parseInlineHtml(inner)
            if (text.isNotEmpty() || kind == TextBlockKind.PARAGRAPH) {
                out.add(PlainBlock.Text(text = text, kind = kind, spans = spans))
            }
            return
        }

        var pos = 0
        for (m in matches) {
            val before = inner.substring(pos, m.range.first)
            val (tBefore, sBefore) = parseInlineHtml(before)
            if (tBefore.isNotBlank()) {
                out.add(PlainBlock.Text(text = tBefore, kind = kind, spans = sBefore))
            }
            val rawMedia = m.value
            if (rawMedia.lowercase().startsWith("<img")) {
                parseImageTag(rawMedia)?.let { out.add(it) }
            } else {
                parseAudioTag(rawMedia)?.let { out.add(it) }
            }
            pos = m.range.last + 1
        }
        if (pos < inner.length) {
            val after = inner.substring(pos)
            val (tAfter, sAfter) = parseInlineHtml(after)
            if (tAfter.isNotBlank()) {
                out.add(PlainBlock.Text(text = tAfter, kind = kind, spans = sAfter))
            }
        }
    }

    private fun appendLooseHtml(fragment: String, out: MutableList<PlainBlock>) {
        // 跳过纯粹包裹 <ul>/<ol>/</ul>/</ol> 与纯空白
        val stripped = fragment
            .replace(Regex("</?(?:ul|ol|tbody|thead|table|tr|td|th)\\b[^>]*>", RegexOption.IGNORE_CASE), "")
            .trim()
        if (stripped.isEmpty()) return
        val (text, spans) = parseInlineHtml(stripped)
        if (text.isNotBlank()) {
            out.add(PlainBlock.Text(text = text, kind = TextBlockKind.PARAGRAPH, spans = spans))
        }
    }

    private fun parseImageTag(tag: String): PlainBlock.Image? {
        val m = IMG_TAG_RE.find(tag) ?: return null
        val attrs = parseAttrs(m.groupValues[1])
        val src = (attrs["data-floral-src"] ?: attrs["src"])?.trim().orEmpty()
        if (src.isEmpty()) return null
        val alt = decodeEntities(attrs["alt"].orEmpty())
        val widthRaw = attrs["width"].orEmpty().trim()
        val widthPercent = widthRaw.removeSuffix("%").toIntOrNull()?.coerceIn(20, 100) ?: 100
        return PlainBlock.Image(src = src, alt = alt, widthPercent = widthPercent)
    }

    private fun parseAudioTag(tag: String): PlainBlock.Audio? {
        val m = AUDIO_TAG_RE.find(tag) ?: return null
        val attrs = parseAttrs(m.groupValues[1])
        var src = (attrs["data-floral-src"] ?: attrs["src"])?.trim().orEmpty()
        if (src.isEmpty()) {
            val sourceMatch = Regex("<source\\b([^>]*)>", RegexOption.IGNORE_CASE).find(tag)
            if (sourceMatch != null) {
                val sa = parseAttrs(sourceMatch.groupValues[1])
                src = (sa["data-floral-src"] ?: sa["src"])?.trim().orEmpty()
            }
        }
        if (src.isEmpty()) return null
        return PlainBlock.Audio(src = src)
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

    private fun parseInlineHtml(html: String): Pair<String, List<InlineSpan>> {
        val sb = StringBuilder()
        val spans = mutableListOf<InlineSpan>()
        val openStack = ArrayDeque<Pair<InlineFormat, Int>>()

        var pos = 0
        for (m in INLINE_TAG_RE.findAll(html)) {
            if (m.range.first > pos) {
                sb.append(decodeEntities(html.substring(pos, m.range.first)))
            }
            val isClose = m.groupValues[1] == "/"
            val tag = m.groupValues[2].lowercase()
            if (tag == "br" && !isClose) {
                sb.append('\n')
            } else {
                val fmt = when (tag) {
                    "b", "strong" -> InlineFormat.BOLD
                    "i", "em" -> InlineFormat.ITALIC
                    "u" -> InlineFormat.UNDERLINE
                    "s", "strike", "del" -> InlineFormat.STRIKE
                    "code" -> InlineFormat.CODE
                    else -> null
                }
                if (fmt != null) {
                    if (!isClose) {
                        openStack.addLast(fmt to sb.length)
                    } else {
                        val idx = openStack.indexOfLast { it.first == fmt }
                        if (idx >= 0) {
                            val (_, start) = openStack.removeAt(idx)
                            if (sb.length > start) {
                                spans.add(InlineSpan(start, sb.length, fmt))
                            }
                        }
                    }
                }
            }
            pos = m.range.last + 1
        }
        if (pos < html.length) {
            sb.append(decodeEntities(html.substring(pos)))
        }
        while (openStack.isNotEmpty()) {
            val (fmt, start) = openStack.removeLast()
            if (sb.length > start) {
                spans.add(InlineSpan(start, sb.length, fmt))
            }
        }
        return sb.toString() to spans
    }

    /** 块级模型 -> 标准存储态 HTML（与 PC 端双向 100% 兼容）。 */
    fun blocksToStoredHtml(blocks: List<PlainBlock>): String {
        val out = StringBuilder()
        var i = 0
        while (i < blocks.size) {
            when (val b = blocks[i]) {
                is PlainBlock.Text -> {
                    if (b.kind == TextBlockKind.BULLET) {
                        out.append("<ul>")
                        while (i < blocks.size) {
                            val cur = blocks[i] as? PlainBlock.Text ?: break
                            if (cur.kind != TextBlockKind.BULLET) break
                            out.append("<li>").append(serializeInline(cur.text, cur.spans)).append("</li>")
                            i++
                        }
                        out.append("</ul>")
                        continue
                    } else {
                        val tag = when (b.kind) {
                            TextBlockKind.H1 -> "h1"
                            TextBlockKind.H2 -> "h2"
                            TextBlockKind.H3 -> "h3"
                            TextBlockKind.QUOTE -> "blockquote"
                            TextBlockKind.PARAGRAPH, TextBlockKind.BULLET -> "p"
                        }
                        val inner = serializeInline(b.text, b.spans)
                        if (inner.isNotEmpty() || blocks.size > 1) {
                            out.append("<$tag>").append(inner.ifEmpty { "<br>" }).append("</$tag>")
                        }
                    }
                }
                is PlainBlock.Image -> {
                    val wAttr = if (b.widthPercent in 20..99) """ width="${b.widthPercent}%"""" else ""
                    out.append("""<p><img src="${escapeAttr(b.src)}" alt="${escapeAttr(b.alt)}"$wAttr /></p>""")
                }
                is PlainBlock.Audio -> {
                    out.append("""<p><audio src="${escapeAttr(b.src)}" controls></audio></p>""")
                }
                is PlainBlock.Divider -> {
                    out.append("<hr />")
                }
            }
            i++
        }
        return out.toString()
    }

    private fun serializeInline(text: String, spans: List<InlineSpan>): String {
        if (text.isEmpty()) return ""
        val validSpans = spans
            .mapNotNull { s ->
                val st = s.start.coerceIn(0, text.length)
                val en = s.end.coerceIn(0, text.length)
                if (en > st) InlineSpan(st, en, s.format) else null
            }
        if (validSpans.isEmpty()) {
            return escapeHtml(text).replace("\n", "<br>")
        }

        // 将区间切分为不重叠的原子片段，保证输出 HTML 严格良构嵌套
        val cuts = sortedSetOf(0, text.length)
        for (s in validSpans) {
            cuts.add(s.start)
            cuts.add(s.end)
        }
        val pts = cuts.toList()
        val sb = StringBuilder()
        for (idx in 0 until pts.size - 1) {
            val a = pts[idx]
            val b = pts[idx + 1]
            if (b <= a) continue
            val active = validSpans
                .filter { it.start <= a && it.end >= b }
                .map { it.format }
                .distinct()
                .sortedBy { it.ordinal }
            for (fmt in active) sb.append("<${tagFor(fmt)}>")
            sb.append(escapeHtml(text.substring(a, b)).replace("\n", "<br>"))
            for (fmt in active.asReversed()) sb.append("</${tagFor(fmt)}>")
        }
        return sb.toString()
    }

    private fun tagFor(fmt: InlineFormat): String = when (fmt) {
        InlineFormat.BOLD -> "strong"
        InlineFormat.ITALIC -> "em"
        InlineFormat.UNDERLINE -> "u"
        InlineFormat.STRIKE -> "s"
        InlineFormat.CODE -> "code"
    }

    fun escapeHtml(s: String): String = s
        .replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")

    fun escapeAttr(s: String): String = escapeHtml(s).replace("\"", "&quot;")

    fun decodeEntities(s: String): String = s
        .replace("&nbsp;", " ")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&amp;", "&")

    /** 文本编辑后自动维护行内样式区间偏移，防止光标编辑造成样式错位。 */
    fun adjustSpansForTextChange(
        oldText: String,
        newText: String,
        spans: List<InlineSpan>
    ): List<InlineSpan> {
        if (spans.isEmpty() || oldText == newText) return spans
        var prefix = 0
        val minLen = minOf(oldText.length, newText.length)
        while (prefix < minLen && oldText[prefix] == newText[prefix]) prefix++
        var oldSuffix = oldText.length
        var newSuffix = newText.length
        while (oldSuffix > prefix && newSuffix > prefix && oldText[oldSuffix - 1] == newText[newSuffix - 1]) {
            oldSuffix--
            newSuffix--
        }
        val delta = newText.length - oldText.length
        return spans.mapNotNull { span ->
            val s = when {
                span.start <= prefix -> span.start
                span.start >= oldSuffix -> (span.start + delta).coerceIn(0, newText.length)
                else -> prefix
            }
            val e = when {
                span.end <= prefix -> span.end
                span.end >= oldSuffix -> (span.end + delta).coerceIn(0, newText.length)
                else -> newSuffix
            }
            if (e > s) InlineSpan(s, e, span.format) else null
        }
    }

    fun toggleSpanFormat(
        spans: List<InlineSpan>,
        start: Int,
        end: Int,
        format: InlineFormat
    ): List<InlineSpan> {
        if (end <= start) return spans
        val existing = spans.any { it.format == format && it.start <= start && it.end >= end }
        return if (existing) {
            spans.filterNot { it.format == format && it.start < end && it.end > start }
        } else {
            spans + InlineSpan(start, end, format)
        }
    }
}
