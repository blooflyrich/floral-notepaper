package com.suji.notes.ui.poster

import android.content.Context
import androidx.compose.runtime.Immutable
import androidx.compose.ui.graphics.toArgb
import com.suji.notes.ui.editor.PlainBlock
import com.suji.notes.ui.editor.PlainHtmlCodec
import com.suji.notes.ui.editor.TextBlockKind
import com.suji.notes.ui.theme.MonetEngine
import com.suji.notes.ui.theme.PAPER_THEME_PRESETS
import java.util.Locale

enum class PosterSealStyle(val wire: String) {
    CINNABAR("cinnabar"),
    THEME("theme");

    companion object {
        fun fromWire(raw: String?): PosterSealStyle =
            if (raw == "theme") THEME else CINNABAR
    }
}

enum class PosterWatermarkDensity(val wire: String) {
    LIGHT("light"),
    MEDIUM("medium"),
    STRONG("strong");

    companion object {
        fun fromWire(raw: String?): PosterWatermarkDensity = when (raw) {
            "medium" -> MEDIUM
            "strong" -> STRONG
            else -> LIGHT
        }
    }
}

@Immutable
data class PosterOptions(
    val footerText: String = "素记 · 纯粹本地",
    val sealText: String = "素记",
    val sealStyle: PosterSealStyle = PosterSealStyle.CINNABAR,
    val watermarkEnabled: Boolean = false,
    val watermarkText: String = "",
    val watermarkDensity: PosterWatermarkDensity = PosterWatermarkDensity.LIGHT,
    val showPaperTexture: Boolean = true,
    val showDate: Boolean = true,
    val showWordCount: Boolean = true,
    val showTags: Boolean = true
) {
    fun normalized(): PosterOptions = copy(
        footerText = footerText.take(48),
        sealText = sealText.take(4),
        watermarkText = watermarkText.take(36)
    )
}

@Immutable
data class PosterLabels(
    val untitled: String = "无标题笔记",
    val emptyBody: String = "（空白笔记）",
    val wordCountSuffix: String = "字",
    val voiceBadge: String = "语音录音"
)

@Immutable
data class PosterPalette(
    val id: String,
    val isDark: Boolean,
    val paperArgb: Int,
    val paperWarmArgb: Int,
    val paperDeepArgb: Int,
    val inkArgb: Int,
    val inkSoftArgb: Int,
    val inkFaintArgb: Int,
    val accentArgb: Int,
    val accentMistArgb: Int
)

object PosterPaletteResolver {
    fun resolve(paperThemeId: String, monetSeedHex: String, monetDark: Boolean): PosterPalette {
        if (paperThemeId == "monet") {
            val p = MonetEngine.buildPalette(monetSeedHex, monetDark)
            return PosterPalette(
                id = "monet",
                isDark = monetDark,
                paperArgb = p.paper.toArgb(),
                paperWarmArgb = p.paperWarm.toArgb(),
                paperDeepArgb = p.paperDeep.toArgb(),
                inkArgb = p.ink.toArgb(),
                inkSoftArgb = p.inkSoft.toArgb(),
                inkFaintArgb = p.inkFaint.toArgb(),
                accentArgb = p.accent.toArgb(),
                accentMistArgb = p.accentMist.toArgb()
            )
        }
        val preset = PAPER_THEME_PRESETS.firstOrNull { it.id == paperThemeId } ?: PAPER_THEME_PRESETS.first()
        return PosterPalette(
            id = preset.id,
            isDark = preset.isDark,
            paperArgb = MonetEngine.hexToColor(preset.paperHex).toArgb(),
            paperWarmArgb = MonetEngine.hexToColor(preset.paperWarmHex).toArgb(),
            paperDeepArgb = MonetEngine.hexToColor(preset.paperDeepHex).toArgb(),
            inkArgb = MonetEngine.hexToColor(preset.inkHex).toArgb(),
            inkSoftArgb = MonetEngine.hexToColor(preset.inkSoftHex).toArgb(),
            inkFaintArgb = MonetEngine.hexToColor(preset.inkFaintHex).toArgb(),
            accentArgb = MonetEngine.hexToColor(preset.accentHex).toArgb(),
            accentMistArgb = MonetEngine.hexToColor(preset.accentMistHex).toArgb()
        )
    }

    fun normalizeThemeId(raw: String?): String =
        if (PAPER_THEME_PRESETS.any { it.id == raw }) raw!! else "xuan"
}

object PosterOptionsStore {
    private const val PREFS_NAME = "suji_poster_options_v1"

    fun load(context: Context, defaultFooter: String, defaultSeal: String): PosterOptions {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        if (!prefs.contains("initialized")) {
            return PosterOptions(footerText = defaultFooter, sealText = defaultSeal)
        }
        return PosterOptions(
            footerText = prefs.getString("footerText", defaultFooter).orEmpty(),
            sealText = prefs.getString("sealText", defaultSeal).orEmpty(),
            sealStyle = PosterSealStyle.fromWire(prefs.getString("sealStyle", null)),
            watermarkEnabled = prefs.getBoolean("watermarkEnabled", false),
            watermarkText = prefs.getString("watermarkText", "").orEmpty(),
            watermarkDensity = PosterWatermarkDensity.fromWire(prefs.getString("watermarkDensity", null)),
            showPaperTexture = prefs.getBoolean("showPaperTexture", true),
            showDate = prefs.getBoolean("showDate", true),
            showWordCount = prefs.getBoolean("showWordCount", true),
            showTags = prefs.getBoolean("showTags", true)
        ).normalized()
    }

    fun save(context: Context, options: PosterOptions) {
        val n = options.normalized()
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
            .putBoolean("initialized", true)
            .putString("footerText", n.footerText)
            .putString("sealText", n.sealText)
            .putString("sealStyle", n.sealStyle.wire)
            .putBoolean("watermarkEnabled", n.watermarkEnabled)
            .putString("watermarkText", n.watermarkText)
            .putString("watermarkDensity", n.watermarkDensity.wire)
            .putBoolean("showPaperTexture", n.showPaperTexture)
            .putBoolean("showDate", n.showDate)
            .putBoolean("showWordCount", n.showWordCount)
            .putBoolean("showTags", n.showTags)
            .apply()
    }
}

sealed interface PosterBlock {
    data class Heading(val level: Int, val text: String) : PosterBlock
    data class Paragraph(val text: String) : PosterBlock
    data class Quote(val text: String) : PosterBlock
    data class ListItem(val prefix: String, val text: String, val checked: Boolean? = null) : PosterBlock
    data class Code(val text: String) : PosterBlock
    data class MathBlock(val latex: String) : PosterBlock
    data object Divider : PosterBlock
    data class Image(val src: String, val alt: String = "") : PosterBlock
    data object AudioBadge : PosterBlock
}

/**
 * 纯 Kotlin 宣纸长图块解析器与日期格式化工具（100% JVM 单测覆盖）。
 */
object PosterContentParser {
    private val HR_RE = Regex("""^(?:---+|\*\*\*+|___+)$""")
    private val MD_IMG_SOLE_RE = Regex("""^!\[([^\]]*)]\((?:<([^>]+)>|([^)\s]+))(?:\s+"[^"]*")?\)$""")
    private val MD_IMG_INLINE_RE = Regex("""!\[([^\]]*)]\((?:<([^>]+)>|([^)\s]+))(?:\s+"[^"]*")?\)""")
    private val HTML_IMG_RE = Regex("""<img\b[^>]*\b(?:data-floral-src|data-floral-image|src)=["']([^"']+)["'][^>]*>""", RegexOption.IGNORE_CASE)
    private val HTML_AUDIO_RE = Regex("""^<audio\b""", RegexOption.IGNORE_CASE)
    private val HEADING_RE = Regex("""^(#{1,3})\s+(.+)$""")
    private val TASK_RE = Regex("""^[-*+]\s+\[([ xX])]\s+(.+)$""")
    private val UL_RE = Regex("""^[-*+]\s+(.+)$""")
    private val OL_RE = Regex("""^(\d+\.)\s+(.+)$""")
    private val QUOTE_RE = Regex("""^>\s*(.*)$""")
    private val CALLOUT_PREFIX_RE = Regex("""^\[![A-Z]+]\s*""", RegexOption.IGNORE_CASE)
    private val ISO_DATE_RE = Regex("""^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}):(\d{2}))?""")

    fun formatPosterDate(iso: String?): String {
        val raw = iso?.trim().orEmpty()
        if (raw.isEmpty()) return ""
        val m = ISO_DATE_RE.find(raw) ?: return raw.take(16)
        val y = m.groupValues[1]; val mo = m.groupValues[2]; val d = m.groupValues[3]
        val hh = m.groupValues[4]; val mm = m.groupValues[5]
        return if (hh.isNotEmpty() && mm.isNotEmpty()) "$y.$mo.$d $hh:$mm" else "$y.$mo.$d"
    }

    fun stripInlineMarkdown(text: String): String = text
        .replace(MD_IMG_INLINE_RE, "")
        .replace(Regex("""\[([^\]]+)]\([^)]+\)"""), "$1")
        .replace(Regex("""\*\*(.+?)\*\*"""), "$1")
        .replace(Regex("""__(.+?)__"""), "$1")
        .replace(Regex("""\*(.+?)\*"""), "$1")
        .replace(Regex("""_(.+?)_"""), "$1")
        .replace(Regex("""~~(.+?)~~"""), "$1")
        .replace(Regex("""`([^`]+)`"""), "$1")
        .replace(Regex("""</?(?:mark|u|strong|b|em|i|s|del|code|span|a)\b[^>]*>""", RegexOption.IGNORE_CASE), "")
        .trim()

    fun parse(content: String, isPlain: Boolean): List<PosterBlock> {
        if (content.isBlank()) return emptyList()
        if (isPlain) return parsePlain(content)
        return parseMarkdown(content)
    }

    private fun parsePlain(html: String): List<PosterBlock> {
        val plainBlocks = PlainHtmlCodec.parseHtmlToBlocks(html)
        val out = mutableListOf<PosterBlock>()
        var orderedCounter = 0
        for (b in plainBlocks) {
            when (b) {
                is PlainBlock.Text -> {
                    val t = b.text.trim()
                    if (b.kind != TextBlockKind.ORDERED) orderedCounter = 0
                    if (t.isEmpty()) continue
                    when (b.kind) {
                        TextBlockKind.H1 -> out.add(PosterBlock.Heading(1, t))
                        TextBlockKind.H2 -> out.add(PosterBlock.Heading(2, t))
                        TextBlockKind.H3 -> out.add(PosterBlock.Heading(3, t))
                        TextBlockKind.QUOTE -> out.add(PosterBlock.Quote(t))
                        TextBlockKind.BULLET -> out.add(PosterBlock.ListItem("•", t))
                        TextBlockKind.ORDERED -> {
                            orderedCounter++
                            out.add(PosterBlock.ListItem("$orderedCounter.", t))
                        }
                        TextBlockKind.PARAGRAPH -> out.add(PosterBlock.Paragraph(t))
                    }
                }
                is PlainBlock.Image -> {
                    orderedCounter = 0
                    if (b.src.isNotBlank()) out.add(PosterBlock.Image(b.src.trim(), b.alt))
                }
                is PlainBlock.Audio -> {
                    orderedCounter = 0
                    out.add(PosterBlock.AudioBadge)
                }
                is PlainBlock.Divider -> {
                    orderedCounter = 0
                    out.add(PosterBlock.Divider)
                }
            }
        }
        return out
    }

    private fun parseMarkdown(md: String): List<PosterBlock> {
        val out = mutableListOf<PosterBlock>()
        val lines = md.replace("\r\n", "\n").split("\n")
        var inCode = false
        val codeBuf = mutableListOf<String>()
        var inMath = false
        val mathBuf = mutableListOf<String>()

        for (raw in lines) {
            val trimmed = raw.trim()
            if (!inMath && trimmed.startsWith("```")) {
                if (inCode) {
                    out.add(PosterBlock.Code(codeBuf.joinToString("\n")))
                    codeBuf.clear()
                    inCode = false
                } else {
                    inCode = true
                }
                continue
            }
            if (inCode) { codeBuf.add(raw); continue }

            if (trimmed == "$$") {
                if (inMath) {
                    val expr = mathBuf.joinToString("\n").trim()
                    if (expr.isNotEmpty()) out.add(PosterBlock.MathBlock(expr))
                    mathBuf.clear()
                    inMath = false
                } else {
                    inMath = true
                }
                continue
            }
            if (inMath) { mathBuf.add(raw); continue }

            if (trimmed.startsWith("$$") && trimmed.endsWith("$$") && trimmed.length > 4) {
                val expr = trimmed.substring(2, trimmed.length - 2).trim()
                if (expr.isNotEmpty()) out.add(PosterBlock.MathBlock(expr))
                continue
            }
            if (trimmed.isEmpty()) continue
            if (HR_RE.matches(trimmed)) { out.add(PosterBlock.Divider); continue }

            val mdImg = MD_IMG_SOLE_RE.matchEntire(trimmed)
            if (mdImg != null) {
                val src = mdImg.groupValues[2].ifEmpty { mdImg.groupValues[3] }.trim()
                if (src.isNotEmpty()) out.add(PosterBlock.Image(src, mdImg.groupValues[1]))
                continue
            }
            val htmlImg = HTML_IMG_RE.find(trimmed)
            if (htmlImg != null) {
                val src = htmlImg.groupValues[1].trim()
                if (src.isNotEmpty()) out.add(PosterBlock.Image(src))
                continue
            }
            if (HTML_AUDIO_RE.containsMatchIn(trimmed)) { out.add(PosterBlock.AudioBadge); continue }

            val heading = HEADING_RE.matchEntire(trimmed)
            if (heading != null) {
                out.add(PosterBlock.Heading(heading.groupValues[1].length, stripInlineMarkdown(heading.groupValues[2])))
                continue
            }
            val task = TASK_RE.matchEntire(trimmed)
            if (task != null) {
                val checked = task.groupValues[1].lowercase(Locale.US) == "x"
                out.add(PosterBlock.ListItem(if (checked) "☑" else "☐", stripInlineMarkdown(task.groupValues[2]), checked))
                continue
            }
            val ul = UL_RE.matchEntire(trimmed)
            if (ul != null) {
                out.add(PosterBlock.ListItem("•", stripInlineMarkdown(ul.groupValues[1])))
                continue
            }
            val ol = OL_RE.matchEntire(trimmed)
            if (ol != null) {
                out.add(PosterBlock.ListItem(ol.groupValues[1], stripInlineMarkdown(ol.groupValues[2])))
                continue
            }
            val quote = QUOTE_RE.matchEntire(trimmed)
            if (quote != null) {
                val q = quote.groupValues[1].replace(CALLOUT_PREFIX_RE, "").trim()
                if (q.isNotEmpty()) out.add(PosterBlock.Quote(stripInlineMarkdown(q)))
                continue
            }

            val inlineImgs = MD_IMG_INLINE_RE.findAll(trimmed)
                .map { it.groupValues[2].ifEmpty { it.groupValues[3] }.trim() }
                .filter { it.isNotEmpty() }
                .toList()
            val clean = stripInlineMarkdown(trimmed)
            if (clean.isNotEmpty()) out.add(PosterBlock.Paragraph(clean))
            inlineImgs.forEach { out.add(PosterBlock.Image(it)) }
        }
        if (inCode && codeBuf.isNotEmpty()) out.add(PosterBlock.Code(codeBuf.joinToString("\n")))
        if (inMath && mathBuf.isNotEmpty()) out.add(PosterBlock.MathBlock(mathBuf.joinToString("\n").trim()))
        return out
    }
}
