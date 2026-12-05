package com.suji.notes.ui.home

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.core.content.FileProvider
import com.suji.notes.core.NoteMetadata
import com.suji.notes.ui.state.HomeDerivedData
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File

@Immutable
data class HomeActions(
    val resolveCoverFile: (String) -> File,
    val onSelectNote: (String) -> Unit,
    val onCreateNote: (kindOverride: String?, categoryOverride: String?) -> Unit,
    val onTogglePin: (String) -> Unit,
    val onSaveTags: (String, List<String>) -> Unit,
    val onMoveCategory: (String, String) -> Unit,
    val onSetPrivacy: (String, String) -> Unit,
    val onDeleteNote: (String) -> Unit,
    val onOpenPoster: (NoteMetadata) -> Unit,
    val onCreateCategory: (String) -> Unit,
    val onRenameCategory: (String, String) -> Unit,
    val onDeleteCategory: (String) -> Unit,
    val onImportMarkdownFile: (String, String) -> Unit,
    val onExportMarkdownFile: (NoteMetadata, String, (String) -> Unit) -> Unit,
    val onSearchQueryChange: (String) -> Unit,
    val onSelectCategory: (String) -> Unit,
    val onToggleTag: (String) -> Unit,
    val onClearTags: () -> Unit,
    val onToggleTagMultiSelect: () -> Unit,
    val onToggleLayout: () -> Unit,
    val onTriggerSync: () -> Unit,
    val onRequestOpenVault: () -> Unit,
    val onLockVault: () -> Unit,
    val onQuickVoice: () -> Unit,
    val onOpenCategories: () -> Unit,
    val onOpenTrash: () -> Unit,
    val onOpenSettings: () -> Unit,
    val onOpenAbout: () -> Unit,
    val onToast: (String) -> Unit
)

internal suspend fun copyUriToImportCache(context: Context, uri: Uri): String? =
    withContext(Dispatchers.IO) {
        runCatching {
            val dir = File(context.cacheDir, "imports").apply { mkdirs() }
            val out = File(dir, "import_${System.currentTimeMillis()}.md")
            context.contentResolver.openInputStream(uri)?.use { input ->
                out.outputStream().use { output -> input.copyTo(output) }
            } ?: return@runCatching null
            out.absolutePath
        }.getOrNull()
    }

internal fun shareExportedMarkdown(
    context: Context,
    target: NoteMetadata,
    onExportMarkdownFile: (NoteMetadata, String, (String) -> Unit) -> Unit,
    onToast: (String) -> Unit
) {
    val safeName = (target.title.ifBlank { "suji-note" })
        .replace(Regex("""[\\/:*?"<>|]"""), "_")
        .take(36)
    val outDir = File(context.cacheDir, "exports").apply { mkdirs() }
    val outFile = File(outDir, "$safeName.md")
    onExportMarkdownFile(target, outFile.absolutePath) { exportedPath ->
        runCatching {
            val uri = FileProvider.getUriForFile(
                context,
                "${context.packageName}.fileprovider",
                File(exportedPath)
            )
            val share = Intent(Intent.ACTION_SEND).apply {
                type = "text/markdown"
                putExtra(Intent.EXTRA_STREAM, uri)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            context.startActivity(Intent.createChooser(share, "导出 Markdown"))
        }.onFailure {
            onToast("已导出至：$exportedPath")
        }
    }
}

@Composable
internal fun HomeDialogsHost(
    tagDialogNote: NoteMetadata?,
    moveDialogNote: NoteMetadata?,
    manageCategoryPath: String?,
    derivedHome: HomeDerivedData,
    categories: List<String>,
    onDismissTag: () -> Unit,
    onDismissMove: () -> Unit,
    onDismissManageCategory: () -> Unit,
    actions: HomeActions
) {
    tagDialogNote?.let { QuickTagDialog(it, derivedHome.allNotebookTags, onDismissTag, actions.onSaveTags) }
    moveDialogNote?.let { MoveCategoryDialog(it, categories, derivedHome.scopedNotes, onDismissMove, actions.onMoveCategory) }
    manageCategoryPath?.let { path ->
        CategoryManageDialog(
            categoryPath = path,
            onDismiss = onDismissManageCategory,
            onRename = { next -> onDismissManageCategory(); actions.onRenameCategory(path, next) },
            onDelete = { onDismissManageCategory(); actions.onDeleteCategory(path) }
        )
    }
}
