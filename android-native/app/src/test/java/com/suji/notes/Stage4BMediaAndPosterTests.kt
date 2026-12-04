package com.suji.notes

import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.TextFieldValue
import com.suji.notes.ui.editor.MarkdownEditHelpers
import com.suji.notes.ui.media.AnnotatorHistory
import com.suji.notes.ui.media.AnnotatorSpec
import com.suji.notes.ui.media.AnnotatorStroke
import com.suji.notes.ui.media.AnnotatorTool
import com.suji.notes.ui.media.NormalizedPoint
import com.suji.notes.ui.media.SujiMediaExporter
import com.suji.notes.ui.poster.PosterBlock
import com.suji.notes.ui.poster.PosterContentParser
import com.suji.notes.ui.poster.PosterOptions
import com.suji.notes.ui.poster.PosterPaletteResolver
import com.suji.notes.ui.state.MediaOverlayStateHolder
import com.suji.notes.ui.theme.extractAllImageSrcs
import com.suji.notes.ui.voice.VoiceNoteFormatter
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.abs

class Stage4BMediaAndPosterTests {

    @Test
    fun voiceFormatterDurationCancelGuardAndWaveform() {
        assertEquals("00:00", VoiceNoteFormatter.formatDuration(0L))
        assertEquals("00:00", VoiceNoteFormatter.formatDuration(-500L))
        assertEquals("00:59", VoiceNoteFormatter.formatDuration(59_400L))
        assertEquals("01:05", VoiceNoteFormatter.formatDuration(65_000L))
        assertEquals("1:02:03", VoiceNoteFormatter.formatDuration(3_723_000L))

        // > 3s 必须二次点击确认取消
        assertFalse(VoiceNoteFormatter.shouldRequireDoubleTapCancel(0L))
        assertFalse(VoiceNoteFormatter.shouldRequireDoubleTapCancel(3_000L))
        assertTrue(VoiceNoteFormatter.shouldRequireDoubleTapCancel(3_001L))

        assertTrue(VoiceNoteFormatter.isTooShort(399L))
        assertFalse(VoiceNoteFormatter.isTooShort(400L))

        val quiet = VoiceNoteFormatter.normalizeAmplitude(0)
        val mid = VoiceNoteFormatter.normalizeAmplitude(2000)
        val loud = VoiceNoteFormatter.normalizeAmplitude(32767)
        assertTrue(quiet in 0.12f..0.20f)
        assertTrue(mid > quiet && mid < loud)
        assertEquals(1.0f, loud, 0.001f)

        val pushed = VoiceNoteFormatter.pushWaveformSample(listOf(0.2f, 0.4f), 0.9f)
        assertEquals(VoiceNoteFormatter.WAVEFORM_BAR_COUNT, pushed.size)
        assertEquals(0.9f, pushed.last(), 0.0001f)

        assertEquals("语音随记 04-09 08:05", VoiceNoteFormatter.buildVoiceNoteTitle(4, 9, 8, 5, "语音随记"))
        assertEquals("Voice Note 12-31 23:59", VoiceNoteFormatter.buildVoiceNoteTitle(12, 31, 23, 59, "Voice Note"))
        assertEquals(
            """<audio src="audio/n1/a.m4a" controls></audio>""",
            VoiceNoteFormatter.buildAudioHtmlTag("audio/n1/a.m4a", isPlain = false)
        )
        assertEquals(
            """<p><audio src="audio/n1/a.m4a" controls></audio></p>""",
            VoiceNoteFormatter.buildAudioHtmlTag("audio/n1/a.m4a", isPlain = true)
        )
    }

    @Test
    fun markdownInsertAudioSupportsCursorAndAppendAtEnd() {
        val base = TextFieldValue("第一行\n第二行", TextRange(3))
        val atCursor = MarkdownEditHelpers.insertAudioMarkdown(base, "audio/id/1.m4a", appendAtEnd = false)
        assertTrue(atCursor.text.startsWith("第一行\n<audio src=\"audio/id/1.m4a\" controls></audio>\n"))
        assertTrue(atCursor.text.endsWith("第二行"))

        val atEnd = MarkdownEditHelpers.insertAudioMarkdown(base, "audio/id/2.m4a", appendAtEnd = true)
        assertTrue(atEnd.text.startsWith("第一行\n第二行\n<audio src=\"audio/id/2.m4a\" controls></audio>\n"))
    }

    @Test
    fun annotatorHistoryUndoRedoAndNormalizedGeometry() {
        val s1 = AnnotatorStroke(AnnotatorTool.BRUSH, 0xFFD9382E.toInt(), 0.01f, listOf(NormalizedPoint(0.1f, 0.2f)))
        val s2 = AnnotatorStroke(AnnotatorTool.ARROW, 0xFF2D5A3D.toInt(), 0.01f, listOf(NormalizedPoint(0.2f, 0.2f), NormalizedPoint(0.8f, 0.7f)))
        val s3 = AnnotatorStroke(AnnotatorTool.TEXT, 0xFFFFFFFF.toInt(), 0.01f, listOf(NormalizedPoint(0.5f, 0.5f)), text = "重点")

        var h = AnnotatorHistory()
        assertFalse(h.canUndo)
        assertFalse(h.canRedo)
        h = h.push(s1).push(s2)
        assertEquals(2, h.strokes.size)
        h = h.undo()
        assertEquals(listOf(s1), h.strokes)
        assertTrue(h.canRedo)
        h = h.redo()
        assertEquals(listOf(s1, s2), h.strokes)
        h = h.undo().push(s3)
        assertFalse(h.canRedo)
        assertEquals(listOf(s1, s3), h.strokes)

        // 横图在竖屏画布居中适配
        val rect = AnnotatorSpec.computeFitImageRect(canvasW = 1000f, canvasH = 2000f, imageW = 2000f, imageH = 1000f)
        assertEquals(0f, rect.left, 0.01f)
        assertEquals(1000f, rect.width, 0.01f)
        assertEquals(500f, rect.height, 0.01f)
        assertEquals(750f, rect.top, 0.01f)

        val norm = rect.toNormalized(500f, 1000f)
        assertEquals(0.5f, norm.x, 0.001f)
        assertEquals(0.5f, norm.y, 0.001f)
        val clamped = rect.toNormalized(-100f, 9999f)
        assertEquals(0f, clamped.x, 0.001f)
        assertEquals(1f, clamped.y, 0.001f)

        // 水平向右箭头的两翼 Y 坐标应对称
        val (left, right) = AnnotatorSpec.computeArrowWings(0f, 100f, 200f, 100f, 30f)
        assertTrue(left.first < 200f && right.first < 200f)
        assertEquals(abs(left.second - 100f), abs(right.second - 100f), 0.05f)

        // 扁平化原图备份键避免跨笔记同名冲突，同时提供 basename 兼容 PC 端
        assertNotEquals(
            AnnotatorSpec.backupKeyForImageRef("images/noteA/photo.png"),
            AnnotatorSpec.backupKeyForImageRef("images/noteB/photo.png")
        )
        assertEquals("photo.png", AnnotatorSpec.basenameForImageRef("images/noteA/photo.png"))
        assertTrue(AnnotatorSpec.isLightColor(0xFFFFFFFF.toInt()))
        assertFalse(AnnotatorSpec.isLightColor(0xFF1A1A18.toInt()))
        assertTrue(AnnotatorSpec.isRemoteImageRef("https://example.com/a.png"))
        assertFalse(AnnotatorSpec.isRemoteImageRef("images/n1/a.png"))
    }

    @Test
    fun multiImageLightboxIndexAndExtraction() {
        val md = """
            ![first](images/n1/1.png)
            正文
            ![space](<images/n1/my photo.jpg>)
            <img data-floral-src="images/n1/3.webp" style="width: 60%">
            ![dup](images/n1/1.png)
        """.trimIndent()
        val srcs = extractAllImageSrcs(md)
        assertEquals(listOf("images/n1/1.png", "images/n1/my photo.jpg", "images/n1/3.webp"), srcs)
        assertEquals(1, MediaOverlayStateHolder.resolveInitialImageIndex(srcs, "images/n1/my photo.jpg"))
        assertEquals(2, MediaOverlayStateHolder.resolveInitialImageIndex(srcs, " images/n1/3.webp "))
        assertEquals(0, MediaOverlayStateHolder.resolveInitialImageIndex(srcs, "missing.png"))
    }

    @Test
    fun posterParserHandlesMarkdownMathPlainHtmlAndPalettes() {
        val md = """
            # 春山行记
            > [!TIP] 轻舟已过万重山
            - [x] 带宣纸
            - [ ] 煮清茶
            1. 启程
            ```kotlin
            println("hi")
            ```
            ${"$$"}
            E = mc^2
            ${"$$"}
            <audio src="audio/n1/v.m4a" controls></audio>
            ---
            行内图 ![a](images/n1/a.png) 伴随**加粗**文字
        """.trimIndent()
        val blocks = PosterContentParser.parse(md, isPlain = false)
        assertEquals(PosterBlock.Heading(1, "春山行记"), blocks[0])
        assertEquals(PosterBlock.Quote("轻舟已过万重山"), blocks[1])
        assertEquals(PosterBlock.ListItem("☑", "带宣纸", true), blocks[2])
        assertEquals(PosterBlock.ListItem("☐", "煮清茶", false), blocks[3])
        assertEquals(PosterBlock.ListItem("1.", "启程", null), blocks[4])
        assertEquals(PosterBlock.Code("""println("hi")"""), blocks[5])
        assertEquals(PosterBlock.MathBlock("E = mc^2"), blocks[6])
        assertEquals(PosterBlock.AudioBadge, blocks[7])
        assertEquals(PosterBlock.Divider, blocks[8])
        assertEquals(PosterBlock.Paragraph("行内图  伴随加粗文字"), blocks[9])
        assertEquals(PosterBlock.Image("images/n1/a.png"), blocks[10])

        val plainHtml = """<h2>随笔</h2><ol><li>一</li><li>二</li></ol><p><audio src="audio/n1/x.m4a" controls></audio></p><hr><img src="images/n1/p.png">"""
        val plainBlocks = PosterContentParser.parse(plainHtml, isPlain = true)
        assertTrue(plainBlocks.contains(PosterBlock.Heading(2, "随笔")))
        assertTrue(plainBlocks.contains(PosterBlock.ListItem("1.", "一")))
        assertTrue(plainBlocks.contains(PosterBlock.ListItem("2.", "二")))
        assertTrue(plainBlocks.contains(PosterBlock.AudioBadge))
        assertTrue(plainBlocks.contains(PosterBlock.Divider))
        assertTrue(plainBlocks.contains(PosterBlock.Image("images/n1/p.png")))

        assertEquals("2026.05.18 09:42", PosterContentParser.formatPosterDate("2026-05-18T09:42:10.123Z"))
        assertEquals("2026.05.18", PosterContentParser.formatPosterDate("2026-05-18"))
        assertEquals("素记_2026", SujiMediaExporter.sanitizeExportName("素记/2026:*?"))

        val opts = PosterOptions(footerText = "a".repeat(80), sealText = "江南春色好", watermarkText = "w".repeat(60)).normalized()
        assertEquals(48, opts.footerText.length)
        assertEquals(4, opts.sealText.length)
        assertEquals(36, opts.watermarkText.length)

        val monetLight = PosterPaletteResolver.resolve("monet", "#4C8C64", monetDark = false)
        val monetDark = PosterPaletteResolver.resolve("monet", "#4C8C64", monetDark = true)
        assertFalse(monetLight.isDark)
        assertTrue(monetDark.isDark)
        assertNotEquals(monetLight.paperArgb, monetDark.paperArgb)
        assertEquals("xuan", PosterPaletteResolver.normalizeThemeId("unknown"))
    }
}
