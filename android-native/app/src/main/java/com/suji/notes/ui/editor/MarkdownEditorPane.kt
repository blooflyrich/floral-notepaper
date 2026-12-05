package com.suji.notes.ui.editor

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.layout.positionInParent
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.suji.notes.R
import com.suji.notes.core.sujiString
import com.suji.notes.ui.theme.LocalSujiColors
import com.suji.notes.ui.theme.LocalSujiFontFamily
import com.suji.notes.ui.theme.SujiTokens
import dev.chrisbanes.haze.HazeState
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.io.File
import kotlin.math.abs
import kotlin.math.roundToInt

/** 计算光标进入可见区所需的滚动目标：仅当光标越出当前可视视口（含呼吸边距）时返回新滚动像素。 */
internal fun computeCursorVisibleScrollTarget(
    cursorTop: Float,
    cursorBottom: Float,
    currentScroll: Float,
    viewportHeight: Float,
    maxScroll: Float,
    comfortMargin: Float
): Int? {
    if (viewportHeight <= 0f) return null
    val visibleBottom = currentScroll + viewportHeight
    return when {
        cursorBottom + comfortMargin > visibleBottom ->
            (cursorBottom + comfortMargin - viewportHeight).roundToInt().coerceIn(0, maxScroll.roundToInt().coerceAtLeast(0))
        cursorTop - comfortMargin < currentScroll ->
            (cursorTop - comfortMargin).roundToInt().coerceIn(0, maxScroll.roundToInt().coerceAtLeast(0))
        else -> null
    }
}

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
    onFocusChanged: (Boolean) -> Unit = {},
    horizontalPadding: Dp = SujiTokens.EditorHorizontalPadding,
    modifier: Modifier = Modifier
) {
    val colors = LocalSujiColors.current
    val fontFamily = LocalSujiFontFamily.current
    val density = LocalDensity.current
    val viewportBounds = LocalEditorViewportBounds.current.value
    val imeBottomPx = WindowInsets.ime.getBottom(density)
    val topPadPx = with(density) { 12.dp.toPx() }
    val comfortMarginPx = with(density) { 32.dp.toPx() }
    var isFocused by remember { mutableStateOf(false) }
    var textLayout by remember { mutableStateOf<TextLayoutResult?>(null) }
    var pendingScrollToEnd by remember { mutableStateOf(false) }

    LaunchedEffect(focusAtEndSignal) {
        if (focusAtEndSignal > 0) {
            pendingScrollToEnd = true
            runCatching { focusRequester.requestFocus() }
            runCatching { scrollState.animateScrollTo(scrollState.maxValue) }
        }
    }

    // 软键盘升起或光标位于长文中下段时，按精确光标坐标实时将编辑行推至 IME 工具栏上方（含 32dp 呼吸留白）
    LaunchedEffect(
        imeBottomPx, viewportBounds?.height, scrollState.maxValue,
        value.selection, value.text.length, isFocused, textLayout
    ) {
        if (imeBottomPx <= 0 || !isFocused) return@LaunchedEffect
        if (pendingScrollToEnd) {
            delay(50L)
            runCatching { scrollState.animateScrollTo(scrollState.maxValue) }
            pendingScrollToEnd = false
            return@LaunchedEffect
        }
        val layout = textLayout ?: return@LaunchedEffect
        val vpH = viewportBounds?.height ?: return@LaunchedEffect
        val caret = value.selection.end.coerceIn(0, value.text.length)
        val rect = runCatching { layout.getCursorRect(caret) }.getOrNull() ?: return@LaunchedEffect
        val target = computeCursorVisibleScrollTarget(
            cursorTop = topPadPx + rect.top,
            cursorBottom = topPadPx + rect.bottom,
            currentScroll = scrollState.value.toFloat(),
            viewportHeight = vpH,
            maxScroll = scrollState.maxValue.toFloat(),
            comfortMargin = comfortMarginPx
        )
        if (target != null && target != scrollState.value) {
            scrollState.scrollTo(target)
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
        onTextLayout = { textLayout = it },
        textStyle = textStyle,
        cursorBrush = SolidColor(colors.accent),
        modifier = modifier
            .fillMaxWidth()
            .heightIn(min = 240.dp)
            .padding(horizontal = horizontalPadding)
            .padding(top = 12.dp, bottom = 44.dp)
            .focusRequester(focusRequester)
            .onFocusChanged { isFocused = it.isFocused; onFocusChanged(it.isFocused) },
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
internal fun MarkdownPreviewBody(
    markdown: String,
    preparsedBlocks: PreparsedMarkdownBlocks?,
    renderHtml: Boolean,
    fontSizeSp: Int,
    scrollState: ScrollState,
    previewFocusRequest: PreviewFocusRequest?,
    onConsumePreviewFocus: (Int) -> Unit,
    selectedImageKey: String?,
    dockHaze: HazeState,
    resolveMediaFile: (String) -> File,
    onSelectImageKey: (String?) -> Unit,
    onMutateMarkdown: (String) -> Unit,
    onPreviewImageFullscreen: (String) -> Unit,
    onAnnotateImage: (String) -> Unit,
    horizontalPadding: Dp = SujiTokens.EditorHorizontalPadding,
    modifier: Modifier = Modifier
) {
    val colors = LocalSujiColors.current
    val density = LocalDensity.current
    val viewportBoundsState = LocalEditorViewportBounds.current
    val topPadPx = with(density) { 12.dp.toPx().roundToInt() }
    val effectiveHtml = remember(markdown, renderHtml) { shouldRenderHtmlMarkdown(markdown, renderHtml) }
    val blocks = remember(markdown, effectiveHtml, preparsedBlocks) {
        if (preparsedBlocks != null && preparsedBlocks.markdown == markdown && preparsedBlocks.effectiveHtml == effectiveHtml) {
            preparsedBlocks.blocks
        } else {
            SujiMarkdownParser.parse(markdown, renderHtml = effectiveHtml)
        }
    }

    // 超长笔记首开先渲染前 24 块（约 2~3 屏），避开进场动画首帧卡顿；有光标定位或用户开滚立即全量展开
    var initialBatchDone by remember {
        mutableStateOf(blocks.size <= 24 || previewFocusRequest != null || scrollState.value > 0)
    }
    LaunchedEffect(Unit) {
        if (!initialBatchDone) {
            delay(165L)
            initialBatchDone = true
        }
    }
    LaunchedEffect(scrollState, initialBatchDone) {
        if (!initialBatchDone) {
            snapshotFlow { scrollState.isScrollInProgress || scrollState.value > 0 }
                .collect { moved -> if (moved) initialBatchDone = true }
        }
    }
    val displayCount = if (initialBatchDone || previewFocusRequest != null) blocks.size else minOf(blocks.size, 24)
    val blockRects = remember(blocks) { arrayOfNulls<IntRange>(blocks.size) }
    var highlightBlockIdx by remember { mutableIntStateOf(-1) }
    val highlightAlpha = remember { Animatable(0f) }

    LaunchedEffect(previewFocusRequest?.signal) {
        val req = previewFocusRequest ?: return@LaunchedEffect
        initialBatchDone = true
        if (blocks.isEmpty()) {
            onConsumePreviewFocus(req.signal)
            return@LaunchedEffect
        }
        val anchor = locatePreviewBlockForCursor(markdown, blocks, req.cursorOffset)
        withFrameNanos { }
        fun computeTarget(): Int {
            val range = blockRects.getOrNull(anchor.blockIndex)
            val vpH = viewportBoundsState.value?.height?.roundToInt() ?: 0
            return when {
                range != null -> computePreviewFocusScrollY(range.first, range.last, anchor, vpH, scrollState.maxValue)
                anchor.atEnd -> scrollState.maxValue
                else -> ((anchor.blockIndex.toFloat() / blocks.size.coerceAtLeast(1)) * scrollState.maxValue).roundToInt()
            }
        }
        scrollState.scrollTo(computeTarget())
        val initialVpH = viewportBoundsState.value?.height?.roundToInt() ?: 0
        highlightBlockIdx = anchor.blockIndex
        highlightAlpha.snapTo(0.15f)
        val adjustJob = launch {
            delay(260L)
            val settledVpH = viewportBoundsState.value?.height?.roundToInt() ?: 0
            if (!scrollState.isScrollInProgress && abs(settledVpH - initialVpH) > 24) {
                runCatching { scrollState.animateScrollTo(computeTarget(), tween(160, easing = SujiTokens.EaseSilky)) }
            }
        }
        try {
            highlightAlpha.animateTo(0f, tween(680, easing = SujiTokens.EaseSilky))
        } finally {
            adjustJob.cancel()
            highlightBlockIdx = -1
            onConsumePreviewFocus(req.signal)
        }
    }

    Column(
        modifier = modifier
            .fillMaxWidth()
            .padding(horizontal = horizontalPadding)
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

        var afterCheckedTask = false
        for (index in 0 until displayCount) {
            val block = blocks[index]
            val dimCompletedMedia = afterCheckedTask && (block is MdBlock.ImageBlock || block is MdBlock.AudioBlock)
            when (block) {
                is MdBlock.ListEntry -> afterCheckedTask = block.isTask && block.checked
                is MdBlock.ImageBlock, is MdBlock.AudioBlock -> Unit
                else -> afterCheckedTask = false
            }
            val glowMod = if (highlightBlockIdx == index) {
                val glowColor = colors.accent
                Modifier.drawBehind {
                    val a = highlightAlpha.value
                    if (a > 0.002f) {
                        val px = 6.dp.toPx()
                        val py = 3.dp.toPx()
                        drawRoundRect(
                            color = glowColor.copy(alpha = a),
                            topLeft = Offset(-px, -py),
                            size = Size(size.width + px * 2f, size.height + py * 2f),
                            cornerRadius = CornerRadius(8.dp.toPx(), 8.dp.toPx())
                        )
                    }
                }
            } else Modifier
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .onPlaced { coords ->
                        val top = topPadPx + coords.positionInParent().y.roundToInt()
                        blockRects[index] = top..(top + coords.size.height)
                    }
                    .then(glowMod)
            ) {
                RenderMdBlock(
                    block, markdown, fontSizeSp, dimCompletedMedia, selectedImageKey, dockHaze,
                    resolveMediaFile, onSelectImageKey, onMutateMarkdown, onPreviewImageFullscreen, onAnnotateImage
                )
            }
        }
    }
}

@Composable
private fun RenderMdBlock(
    block: MdBlock,
    markdown: String,
    fontSizeSp: Int,
    dimMedia: Boolean = false,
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
            MarkdownRichInlineText(
                inlines = block.inlines,
                fontSize = fontSizeSp.sp,
                color = if (dimMedia) colors.inkFaint.copy(alpha = 0.56f) else colors.inkSoft,
                forceStrike = dimMedia
            )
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
                    child, markdown, fontSizeSp, false, selectedImageKey, dockHaze,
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
                renderChildBlock = { child, childDim ->
                    RenderMdBlock(
                        child, markdown, fontSizeSp, dimMedia || childDim, selectedImageKey, dockHaze,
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
                dimmed = dimMedia,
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
            InlineAudioCard(
                src = block.src,
                resolveMediaFile = resolveMediaFile,
                modifier = if (dimMedia) Modifier.alpha(0.55f) else Modifier
            )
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
