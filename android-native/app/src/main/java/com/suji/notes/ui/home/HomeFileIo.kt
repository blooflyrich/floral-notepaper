package com.suji.notes.ui.home

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.core.content.FileProvider
import com.suji.notes.core.NoteMetadata
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File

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
