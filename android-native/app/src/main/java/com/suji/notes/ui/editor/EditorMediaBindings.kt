package com.suji.notes.ui.editor

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.ui.platform.LocalContext
import com.suji.notes.R
import com.suji.notes.core.sujiString
import com.suji.notes.ui.media.AnnotatorSpec
import com.suji.notes.ui.state.AppSessionViewModel
import com.suji.notes.ui.state.PosterNoteData
import com.suji.notes.ui.theme.extractAllImageSrcs
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

internal data class EditorMediaActions(
    val pickImage: () -> Unit,
    val pasteImage: () -> Unit,
    val recordVoice: () -> Unit,
    val openLightbox: (String) -> Unit,
    val openAnnotator: (String) -> Unit,
    val openPoster: () -> Unit
)

/** 集中组装编辑器的选图、剪贴板贴图、追加语音、多图高清灯箱、涂鸦标注与宣纸长图回调。 */
@Composable
internal fun rememberEditorMediaActions(
    controller: EditorSessionController,
    vm: AppSessionViewModel,
    uiScope: CoroutineScope,
    onClearAndDismiss: (Boolean) -> Unit
): EditorMediaActions {
    val context = LocalContext.current
    val appendedVoiceMsg = sujiString(R.string.tr_voice_appended)
    val saveVoiceFailedMsg = sujiString(R.string.tr_voice_save_failed)
    val localOnlyAnnotateMsg = sujiString(R.string.tr_lightbox_local_only_annotate)

    val imagePicker = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        uiScope.launch {
            val loaded = EditorMediaIo.readImageUriBytes(context, uri)
            if (loaded != null) controller.insertImageBytes(loaded.first, loaded.second)
            else vm.showToast("无法读取所选图片或文件超过 20 MB")
        }
    }

    return EditorMediaActions(
        pickImage = { imagePicker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) },
        pasteImage = {
            uiScope.launch {
                val loaded = EditorMediaIo.readClipboardImageBytes(context)
                if (loaded != null) controller.insertImageBytes(loaded.first, loaded.second)
                else vm.showToast("剪贴板中未检测到图片")
            }
        },
        recordVoice = {
            val atEnd = !controller.isPlain && controller.markdownMode == MarkdownViewMode.PREVIEW
            onClearAndDismiss(true)
            vm.media.startEditorVoice { tempFile ->
                controller.insertAudioFromTempFile(tempFile, appendedVoiceMsg, saveVoiceFailedMsg, appendAtEnd = atEnd)
            }
        },
        openLightbox = { clickedSrc ->
            vm.media.openLightbox(
                noteId = controller.noteId,
                allImages = extractAllImageSrcs(controller.currentContent),
                clickedSrc = clickedSrc,
                canAnnotate = controller.noteId.isNotBlank(),
                onReplaceImage = controller::replaceImageReference
            )
        },
        openAnnotator = { src ->
            if (controller.noteId.isBlank() || AnnotatorSpec.isRemoteImageRef(src)) {
                vm.showToast(localOnlyAnnotateMsg)
            } else {
                onClearAndDismiss(true)
                vm.media.openAnnotator(controller.noteId, src, controller::replaceImageReference)
            }
        },
        openPoster = {
            onClearAndDismiss(true)
            vm.media.openPosterDirect(
                PosterNoteData(
                    title = controller.title,
                    content = controller.currentContent,
                    isPlain = controller.isPlain,
                    category = controller.category,
                    tags = controller.tags,
                    updatedAt = controller.updatedAt,
                    wordCount = controller.wordCount
                )
            )
        }
    )
}
