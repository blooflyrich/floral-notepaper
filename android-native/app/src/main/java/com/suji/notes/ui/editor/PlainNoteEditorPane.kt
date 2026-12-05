package com.suji.notes.ui.editor

import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.suji.notes.ui.theme.LocalSujiColors
import com.suji.notes.ui.theme.SujiTokens
import dev.chrisbanes.haze.HazeState
import java.io.File

/**
 * 增强版普通笔记（PlainNote）纯原生块编辑器容器：
 * 托管每块完整 `TextFieldValue`（保 IME `composition`）与焦点池，支持回车拆块、行首退格合并与跨块导航。
 */
@Composable
fun PlainNoteEditorPane(
    blocks: List<PlainBlock>,
    fontSizeSp: Int,
    activeBlockId: String?,
    focusRequest: Pair<String, Int>?,
    selectedImageId: String?,
    dockHaze: HazeState,
    resolveMediaFile: (String) -> File,
    onBlocksChange: (List<PlainBlock>, Boolean) -> Unit,
    onActiveBlockFocus: (String, TextRange) -> Unit,
    onFocusRequestConsumed: () -> Unit,
    onRequestFocus: (String, Int) -> Unit,
    onSelectImageId: (String?) -> Unit,
    onPreviewImageFullscreen: (String) -> Unit,
    onAnnotateImage: (String) -> Unit,
    onSlashTriggerChange: (String?, SlashTrigger?) -> Unit,
    onBodyFocusChanged: (Boolean) -> Unit = {},
    horizontalPadding: Dp = SujiTokens.EditorHorizontalPadding,
    modifier: Modifier = Modifier
) {
    val fieldValues = remember { mutableStateMapOf<String, TextFieldValue>() }
    val focusRequesters = remember { mutableStateMapOf<String, FocusRequester>() }

    LaunchedEffect(blocks) {
        val validIds = blocks.mapTo(HashSet()) { it.id }
        fieldValues.keys.retainAll(validIds)
        focusRequesters.keys.retainAll(validIds)
        blocks.forEach { b ->
            if (b is PlainBlock.Text) {
                val existing = fieldValues[b.id]
                if (existing == null) {
                    fieldValues[b.id] = TextFieldValue(b.text, TextRange(b.text.length))
                } else if (existing.text != b.text) {
                    val safeSel = TextRange(
                        existing.selection.start.coerceIn(0, b.text.length),
                        existing.selection.end.coerceIn(0, b.text.length)
                    )
                    fieldValues[b.id] = TextFieldValue(b.text, safeSel)
                }
            }
        }
    }

    LaunchedEffect(focusRequest, blocks) {
        val (targetId, cursor) = focusRequest ?: return@LaunchedEffect
        val targetBlock = blocks.firstOrNull { it.id == targetId } as? PlainBlock.Text ?: return@LaunchedEffect
        fieldValues[targetId] = TextFieldValue(targetBlock.text, TextRange(cursor.coerceIn(0, targetBlock.text.length)))
        runCatching { focusRequesters.getOrPut(targetId) { FocusRequester() }.requestFocus() }
        onFocusRequestConsumed()
    }

    Column(
        modifier = modifier
            .fillMaxWidth()
            .onFocusChanged { onBodyFocusChanged(it.hasFocus) }
            .padding(horizontal = horizontalPadding)
            .padding(top = 10.dp, bottom = 36.dp),
        verticalArrangement = Arrangement.spacedBy(5.dp)
    ) {
        blocks.forEachIndexed { index, block ->
            key(block.id) {
                PlainBlockSlot(
                    blocks = blocks,
                    index = index,
                    block = block,
                    fontSizeSp = fontSizeSp,
                    activeBlockId = activeBlockId,
                    selectedImageId = selectedImageId,
                    fieldValues = fieldValues,
                    focusRequesters = focusRequesters,
                    dockHaze = dockHaze,
                    resolveMediaFile = resolveMediaFile,
                    onBlocksChange = onBlocksChange,
                    onActiveBlockFocus = onActiveBlockFocus,
                    onRequestFocus = onRequestFocus,
                    onSelectImageId = onSelectImageId,
                    onPreviewImageFullscreen = onPreviewImageFullscreen,
                    onAnnotateImage = onAnnotateImage,
                    onSlashTriggerChange = onSlashTriggerChange
                )
            }
        }

        Box(
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(min = 160.dp)
                .clickable(remember { MutableInteractionSource() }, indication = null) {
                    onSelectImageId(null)
                    val lastText = blocks.lastOrNull() as? PlainBlock.Text
                    if (lastText != null) {
                        onRequestFocus(lastText.id, lastText.text.length)
                    } else {
                        val appended = PlainBlock.Text()
                        onBlocksChange(blocks + appended, false)
                        onRequestFocus(appended.id, 0)
                    }
                }
        )
    }
}

@Composable
private fun PlainBlockSlot(
    blocks: List<PlainBlock>,
    index: Int,
    block: PlainBlock,
    fontSizeSp: Int,
    activeBlockId: String?,
    selectedImageId: String?,
    fieldValues: MutableMap<String, TextFieldValue>,
    focusRequesters: MutableMap<String, FocusRequester>,
    dockHaze: HazeState,
    resolveMediaFile: (String) -> File,
    onBlocksChange: (List<PlainBlock>, Boolean) -> Unit,
    onActiveBlockFocus: (String, TextRange) -> Unit,
    onRequestFocus: (String, Int) -> Unit,
    onSelectImageId: (String?) -> Unit,
    onPreviewImageFullscreen: (String) -> Unit,
    onAnnotateImage: (String) -> Unit,
    onSlashTriggerChange: (String?, SlashTrigger?) -> Unit
) {
    val colors = LocalSujiColors.current
    when (block) {
        is PlainBlock.Text -> {
            val tfv = fieldValues[block.id] ?: TextFieldValue(block.text, TextRange(block.text.length))
            val fr = remember(block.id) { focusRequesters.getOrPut(block.id) { FocusRequester() } }
            val orderedNum = if (block.kind == TextBlockKind.ORDERED) PlainBlockOps.orderedListNumber(blocks, index) else 1
            PlainTextBlockRow(
                block = block,
                value = tfv,
                fontSizeSp = fontSizeSp,
                orderedIndex = orderedNum,
                isOnlyEmptyBlock = blocks.size == 1 && block.text.isEmpty(),
                isFocused = activeBlockId == block.id,
                focusRequester = fr,
                onValueChange = { nextTfv ->
                    handlePlainTextValueChange(
                        blocks, index, block, nextTfv, fieldValues,
                        onBlocksChange, onActiveBlockFocus, onRequestFocus, onSlashTriggerChange
                    )
                },
                onFocused = {
                    onSelectImageId(null)
                    onActiveBlockFocus(block.id, (fieldValues[block.id] ?: tfv).selection)
                },
                onBackspaceAtStart = {
                    val res = PlainBlockOps.mergeBlockWithPrevious(blocks, block.id)
                    if (res.selectedMediaBlockId != null) {
                        onSelectImageId(res.selectedMediaBlockId)
                    } else if (res.blocks != blocks) {
                        val txt = (res.blocks.firstOrNull { it.id == res.focusBlockId } as? PlainBlock.Text)?.text.orEmpty()
                        fieldValues[res.focusBlockId] = TextFieldValue(txt, TextRange(res.cursorOffset.coerceIn(0, txt.length)))
                        onBlocksChange(res.blocks, true)
                        onRequestFocus(res.focusBlockId, res.cursorOffset)
                    }
                },
                onMoveAcrossBlock = { forward ->
                    val adjId = PlainBlockOps.findAdjacentTextBlockId(blocks, block.id, forward) ?: return@PlainTextBlockRow
                    val adjText = (blocks.firstOrNull { it.id == adjId } as? PlainBlock.Text)?.text.orEmpty()
                    onRequestFocus(adjId, if (forward) 0 else adjText.length)
                }
            )
        }
        is PlainBlock.Image -> {
            ResizableNoteImageBlock(
                src = block.src,
                alt = block.alt,
                widthPercent = block.widthPercent,
                selected = selectedImageId == block.id,
                dockHaze = dockHaze,
                resolveMediaFile = resolveMediaFile,
                onSelectToggle = { onSelectImageId(if (selectedImageId == block.id) null else block.id) },
                onCommitWidth = { nextPct ->
                    onBlocksChange(blocks.toMutableList().apply { this[index] = block.copy(widthPercent = nextPct ?: 100) }, true)
                },
                onPreviewFullscreen = { onSelectImageId(null); onPreviewImageFullscreen(block.src) },
                onAnnotate = { onSelectImageId(null); onAnnotateImage(block.src) },
                onDelete = {
                    onSelectImageId(null)
                    onBlocksChange(blocks.toMutableList().apply { removeAt(index) }, true)
                }
            )
        }
        is PlainBlock.Audio -> {
            InlineAudioCard(
                src = block.src,
                resolveMediaFile = resolveMediaFile,
                onDelete = { onBlocksChange(blocks.toMutableList().apply { removeAt(index) }, true) }
            )
        }
        is PlainBlock.Divider -> {
            Row(
                modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                HorizontalDivider(color = colors.paperDeep.copy(alpha = 0.85f), thickness = 1.dp, modifier = Modifier.weight(1f))
                Icon(
                    imageVector = Icons.Rounded.DeleteOutline,
                    contentDescription = "删除分割线",
                    tint = colors.inkGhost.copy(alpha = 0.6f),
                    modifier = Modifier.size(16.dp).clickable {
                        onBlocksChange(blocks.toMutableList().apply { removeAt(index) }, true)
                    }
                )
            }
        }
    }
}

private fun handlePlainTextValueChange(
    blocks: List<PlainBlock>,
    index: Int,
    block: PlainBlock.Text,
    nextTfv: TextFieldValue,
    fieldValues: MutableMap<String, TextFieldValue>,
    onBlocksChange: (List<PlainBlock>, Boolean) -> Unit,
    onActiveBlockFocus: (String, TextRange) -> Unit,
    onRequestFocus: (String, Int) -> Unit,
    onSlashTriggerChange: (String?, SlashTrigger?) -> Unit
) {
    val prevText = block.text
    if (nextTfv.composition == null && nextTfv.selection.collapsed && nextTfv.text.length == prevText.length + 1) {
        val ins = nextTfv.selection.start - 1
        if (ins in nextTfv.text.indices && nextTfv.text[ins] == '\n') {
            val res = PlainBlockOps.splitTextBlock(blocks, block.id, ins)
            res.blocks.forEach { b ->
                if (b is PlainBlock.Text && (b.id == block.id || b.id == res.focusBlockId)) {
                    val c = if (b.id == res.focusBlockId) res.cursorOffset else b.text.length
                    fieldValues[b.id] = TextFieldValue(b.text, TextRange(c.coerceIn(0, b.text.length)))
                }
            }
            onSlashTriggerChange(null, null)
            onBlocksChange(res.blocks, true)
            onRequestFocus(res.focusBlockId, res.cursorOffset)
            return
        }
    }

    fieldValues[block.id] = nextTfv
    onActiveBlockFocus(block.id, nextTfv.selection)
    if (nextTfv.text != prevText) {
        val shiftedSpans = PlainHtmlCodec.adjustSpansForTextChange(prevText, nextTfv.text, block.spans)
        onBlocksChange(blocks.toMutableList().apply { this[index] = block.copy(text = nextTfv.text, spans = shiftedSpans) }, nextTfv.composition == null)
    }
    val trigger = if (nextTfv.composition == null && nextTfv.selection.collapsed) {
        SlashCommandEngine.detectTrigger(nextTfv.text, nextTfv.selection.start)
    } else null
    onSlashTriggerChange(if (trigger != null) block.id else null, trigger)
}
