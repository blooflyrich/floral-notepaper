package com.suji.notes.ui.editor

import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Edit
import androidx.compose.material.icons.rounded.FolderOpen
import androidx.compose.material.icons.rounded.Mic
import androidx.compose.material.icons.rounded.PushPin
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.suji.notes.R
import com.suji.notes.core.sujiString
import com.suji.notes.ui.design.SujiGlassSurface
import com.suji.notes.ui.home.sujiTightTextStyle
import com.suji.notes.ui.theme.LocalSujiColors
import com.suji.notes.ui.theme.LocalSujiFontFamily
import com.suji.notes.ui.theme.SujiTokens
import dev.chrisbanes.haze.HazeState
import kotlinx.coroutines.delay
import java.io.File

/**
 * Markdown 源码编辑器：
 * - 直接持有完整 `TextFieldValue` 保留中文输入法 `composition`；
 * - 左右严格对称 `20.dp`（`SujiTokens.EditorHorizontalPadding`）；
 * - 响应 `focusAtEndSignal` 预览切编辑时自动聚焦并滚到底部续写；
 * - 仅在 `composition == null` 时检测 `/` 斜杠快捷命令。
 */
@Composable
fun MarkdownSourcePane(
    value: TextFieldValue,
    fontSizeSp: Int,
    focusRequester: FocusRequester,
    focusAtEndSignal: Int,
    scrollState: ScrollState,
    onValueChange: (TextFieldValue) -> Unit,
    onSlashTriggerChange: (SlashTrigger?) -> Unit,
    modifier: Modifier = Modifier
) {
    val colors = LocalSujiColors.current
    val fontFamily = LocalSujiFontFamily.current
    val density = LocalDensity.current
    val imeBottomPx = WindowInsets.ime.getBottom(density)
    var pendingScrollToEnd by remember { mutableStateOf(false) }

    LaunchedEffect(focusAtEndSignal) {
        if (focusAtEndSignal > 0) {
            pendingScrollToEnd = true
            runCatching { focusRequester.requestFocus() }
            runCatching { scrollState.animateScrollTo(scrollState.maxValue) }
        }
    }

    // 软键盘动画完全展开后补滚到底部，确保末尾连续空行与光标稳稳露出在 IME 工具栏上方
    LaunchedEffect(imeBottomPx, value.text.length) {
        if (imeBottomPx > 0 && (pendingScrollToEnd || value.selection.collapsed && value.selection.start >= value.text.length)) {
            delay(50L)
            runCatching { scrollState.animateScrollTo(scrollState.maxValue) }
            pendingScrollToEnd = false
        }
    }

    val textStyle = TextStyle(
        fontFamily = fontFamily,
        fontSize = fontSizeSp.sp,
        lineHeight = (fontSizeSp * 1.85f).sp,
        color = colors.inkSoft
    )

    BasicTextField(
        value = value,
        onValueChange = { next ->
            onValueChange(next)
            val trigger = if (next.composition == null && next.selection.collapsed) {
                SlashCommandEngine.detectTrigger(next.text, next.selection.start)
            } else {
                null
            }
            onSlashTriggerChange(trigger)
        },
        textStyle = textStyle,
        cursorBrush = SolidColor(colors.accent),
        modifier = modifier
            .fillMaxWidth()
            .heightIn(min = 240.dp)
            .padding(horizontal = SujiTokens.EditorHorizontalPadding)
            .padding(top = 12.dp, bottom = 44.dp)
            .focusRequester(focusRequester),
        decorationBox = { inner ->
            Box(modifier = Modifier.fillMaxWidth()) {
                if (value.text.isEmpty()) {
                    Text(
                        text = "${sujiString(R.string.tr_main_editor_content_placeholder)}（键入 / 可快捷插入）",
                        style = textStyle.copy(color = colors.inkGhost.copy(alpha = 0.55f))
                    )
                }
                inner()
            }
        }
    )
}

/**
 * Markdown 实时预览正文（支持 JLaTeXMath 块/行内公式、代码块常驻复制、图片拖拽百分比缩放、嵌套待办勾选与语音条）。
 */
@Composable
fun MarkdownPreviewBody(
    markdown: String,
    renderHtml: Boolean,
    fontSizeSp: Int,
    selectedImageKey: String?,
    dockHaze: HazeState,
    resolveMediaFile: (String) -> File,
    onSelectImageKey: (String?) -> Unit,
    onMutateMarkdown: (String) -> Unit,
    onPreviewImageFullscreen: (String) -> Unit,
    onAnnotateImage: (String) -> Unit,
    modifier: Modifier = Modifier
) {
    val colors = LocalSujiColors.current
    val blocks = remember(markdown, renderHtml) {
        val effectiveHtml = renderHtml || HTML_HINT_RE.containsMatchIn(markdown)
        SujiMarkdownParser.parse(markdown, renderHtml = effectiveHtml)
    }

    Column(
        modifier = modifier
            .fillMaxWidth()
            .padding(horizontal = SujiTokens.EditorHorizontalPadding)
            .padding(top = 12.dp, bottom = 104.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        if (blocks.isEmpty()) {
            Text(
                text = sujiString(R.string.tr_markdown_empty_hint),
                fontSize = fontSizeSp.sp,
                color = colors.inkGhost.copy(alpha = 0.7f),
                modifier = Modifier.padding(top = 16.dp)
            )
            return@Column
        }

        blocks.forEach { block ->
            RenderMdBlock(
                block = block,
                markdown = markdown,
                fontSizeSp = fontSizeSp,
                selectedImageKey = selectedImageKey,
                dockHaze = dockHaze,
                resolveMediaFile = resolveMediaFile,
                onSelectImageKey = onSelectImageKey,
                onMutateMarkdown = onMutateMarkdown,
                onPreviewImageFullscreen = onPreviewImageFullscreen,
                onAnnotateImage = onAnnotateImage
            )
        }
    }
}

@Composable
private fun RenderMdBlock(
    block: MdBlock,
    markdown: String,
    fontSizeSp: Int,
    selectedImageKey: String?,
    dockHaze: HazeState,
    resolveMediaFile: (String) -> File,
    onSelectImageKey: (String?) -> Unit,
    onMutateMarkdown: (String) -> Unit,
    onPreviewImageFullscreen: (String) -> Unit,
    onAnnotateImage: (String) -> Unit
) {
    val colors = LocalSujiColors.current
    when (block) {
        is MdBlock.HeadingBlock -> {
            val scale = when (block.level) {
                1 -> 1.48f
                2 -> 1.28f
                3 -> 1.14f
                else -> 1.04f
            }
            MarkdownRichInlineText(
                inlines = block.inlines,
                fontSize = (fontSizeSp * scale).sp,
                lineHeight = (fontSizeSp * scale * 1.42f).sp,
                fontWeight = FontWeight.Bold,
                color = colors.ink,
                modifier = Modifier.padding(top = if (block.level <= 2) 8.dp else 4.dp, bottom = 2.dp)
            )
        }
        is MdBlock.ParagraphBlock -> {
            MarkdownRichInlineText(inlines = block.inlines, fontSize = fontSizeSp.sp)
        }
        is MdBlock.MathBlock -> {
            LatexFormulaView(latex = block.latex, color = colors.ink, fontSize = fontSizeSp.sp, isDisplayBlock = true)
        }
        is MdBlock.CodeBlock -> {
            CodeBlockCard(language = block.language, code = block.code)
        }
        is MdBlock.QuoteBlock -> {
            MarkdownQuoteBlockView(block = block, bodySp = fontSizeSp, renderChildBlock = { child ->
                RenderMdBlock(
                    child, markdown, fontSizeSp, selectedImageKey, dockHaze,
                    resolveMediaFile, onSelectImageKey, onMutateMarkdown, onPreviewImageFullscreen, onAnnotateImage
                )
            })
        }
        is MdBlock.ListEntry -> {
            MarkdownListEntryView(
                entry = block,
                bodySp = fontSizeSp,
                onToggleTask = { ordinal ->
                    onMutateMarkdown(SujiMarkdownParser.toggleTaskCheckbox(markdown, ordinal))
                },
                renderChildBlock = { child ->
                    RenderMdBlock(
                        child, markdown, fontSizeSp, selectedImageKey, dockHaze,
                        resolveMediaFile, onSelectImageKey, onMutateMarkdown, onPreviewImageFullscreen, onAnnotateImage
                    )
                }
            )
        }
        is MdBlock.ImageBlock -> {
            val key = "${block.src}#${block.occurrenceIndex}"
            ResizableNoteImageBlock(
                src = block.src,
                alt = block.alt,
                widthPercent = block.widthPercent,
                selected = selectedImageKey == key,
                dockHaze = dockHaze,
                resolveMediaFile = resolveMediaFile,
                onSelectToggle = { onSelectImageKey(if (selectedImageKey == key) null else key) },
                onCommitWidth = { nextPct ->
                    onMutateMarkdown(SujiMarkdownParser.updateImageWidth(markdown, block.src, block.occurrenceIndex, nextPct))
                },
                onPreviewFullscreen = { onSelectImageKey(null); onPreviewImageFullscreen(block.src) },
                onAnnotate = { onSelectImageKey(null); onAnnotateImage(block.src) }
            )
        }
        is MdBlock.AudioBlock -> {
            InlineAudioCard(src = block.src, resolveMediaFile = resolveMediaFile)
        }
        is MdBlock.TableData -> {
            MarkdownTableBlockView(table = block, bodySp = fontSizeSp)
        }
        MdBlock.HorizontalRule -> {
            HorizontalDivider(
                color = colors.paperDeep.copy(alpha = 0.75f),
                thickness = 0.9.dp,
                modifier = Modifier.padding(vertical = 8.dp)
            )
        }
    }
}

/**
 * 1:1 复刻 v3.2.0 预览右手悬浮胶囊：`[📁 | 📌 置顶 | 🎤 | ✏️ 编辑]`，下滚平滑隐退、上滚浮现。
 */
@Composable
fun PreviewRightHandFloatingCapsule(
    scrollState: ScrollState,
    pinned: Boolean,
    dockHaze: HazeState,
    onMoveCategory: () -> Unit,
    onTogglePin: () -> Unit,
    onAppendVoice: () -> Unit,
    onEnterEditAtEnd: () -> Unit,
    modifier: Modifier = Modifier
) {
    val colors = LocalSujiColors.current
    val fontFamily = LocalSujiFontFamily.current
    var hidden by remember { mutableStateOf(false) }
    var lastScroll by remember { mutableIntStateOf(0) }

    LaunchedEffect(scrollState) {
        snapshotFlow { scrollState.value to scrollState.maxValue }.collect { (cur, maxVal) ->
            val delta = cur - lastScroll
            val nearBottom = maxVal > 0 && cur >= (maxVal - 24).coerceAtLeast(0)
            if (cur <= 12 || nearBottom) hidden = false
            else if (delta > 18) hidden = true
            else if (delta < -4) hidden = false
            lastScroll = cur
        }
    }

    val translateY by animateDpAsState(
        targetValue = if (hidden) 84.dp else 0.dp,
        animationSpec = tween(220, easing = SujiTokens.EaseOut),
        label = "previewCapsuleY"
    )
    val alpha by animateFloatAsState(
        targetValue = if (hidden) 0f else 1f,
        animationSpec = tween(200),
        label = "previewCapsuleAlpha"
    )

    Box(
        modifier = modifier
            .navigationBarsPadding()
            .padding(bottom = 16.dp)
            .offset(y = translateY)
            .alpha(alpha)
    ) {
        SujiGlassSurface(
            hazeState = dockHaze,
            shape = RoundedCornerShape(50),
            enablePrism = false,
            elevation = 9.dp
        ) {
            Row(
                modifier = Modifier.padding(horizontal = 6.dp, vertical = 5.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                Box(
                    modifier = Modifier.size(36.dp).clip(CircleShape).clickable(enabled = !hidden, onClick = onMoveCategory),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(Icons.Rounded.FolderOpen, "移动到分类", tint = colors.inkSoft, modifier = Modifier.size(16.dp))
                }
                Row(
                    modifier = Modifier
                        .height(36.dp)
                        .clip(RoundedCornerShape(50))
                        .background(if (pinned) colors.accentMist else colors.paper.copy(alpha = 0f))
                        .clickable(enabled = !hidden, onClick = onTogglePin)
                        .padding(horizontal = 11.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    Icon(Icons.Rounded.PushPin, null, tint = if (pinned) colors.accent else colors.inkSoft, modifier = Modifier.size(13.dp))
                    Text(
                        text = if (pinned) "已置顶" else "置顶",
                        style = sujiTightTextStyle(fontFamily, 12.sp, 15.sp, if (pinned) colors.accent else colors.inkSoft, FontWeight.Medium),
                        maxLines = 1,
                        softWrap = false
                    )
                }
                Box(
                    modifier = Modifier.size(36.dp).clip(CircleShape).clickable(enabled = !hidden, onClick = onAppendVoice),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(Icons.Rounded.Mic, "追加语音录音", tint = colors.accent, modifier = Modifier.size(17.dp))
                }
                Row(
                    modifier = Modifier
                        .height(36.dp)
                        .clip(RoundedCornerShape(50))
                        .background(colors.accent)
                        .clickable(enabled = !hidden, onClick = onEnterEditAtEnd)
                        .padding(horizontal = 15.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(5.dp)
                ) {
                    Icon(Icons.Rounded.Edit, null, tint = colors.onAccent, modifier = Modifier.size(14.dp))
                    Text(
                        text = sujiString(R.string.tr_settings_default_view_edit),
                        style = sujiTightTextStyle(fontFamily, 12.5.sp, 16.sp, colors.onAccent, FontWeight.Medium),
                        maxLines = 1,
                        softWrap = false
                    )
                }
            }
        }
    }
}

private val HTML_HINT_RE = Regex(
    """<\s*(?:div|span|table|br|p|center|font|u|mark|img|audio|source|section|blockquote|h[1-6])\b""",
    RegexOption.IGNORE_CASE
)
