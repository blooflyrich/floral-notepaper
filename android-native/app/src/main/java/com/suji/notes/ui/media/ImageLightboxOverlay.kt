package com.suji.notes.ui.media

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Brush
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Download
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.suji.notes.R
import com.suji.notes.core.sujiString
import com.suji.notes.ui.home.sujiTightTextStyle
import com.suji.notes.ui.state.LightboxSession
import com.suji.notes.ui.theme.LocalSujiFontFamily
import kotlinx.coroutines.launch
import me.saket.telephoto.zoomable.ZoomSpec
import me.saket.telephoto.zoomable.coil3.ZoomableAsyncImage
import me.saket.telephoto.zoomable.rememberZoomableImageState
import me.saket.telephoto.zoomable.rememberZoomableState
import java.io.File

/**
 * 全屏多图高清缩放灯箱（基于 `HorizontalPager` + `me.saket.telephoto:zoomable-image-coil3`）：
 * - 支持双指无极缩放（最高 5×）、双击放大/复位、多图左右丝滑翻页；
 * - 顶栏提供页码计数、本地图片一键「标注」与 `MediaStore` 零权限「存相册」。
 */
@Composable
fun ImageLightboxOverlay(
    session: LightboxSession?,
    resolveMediaFile: (String) -> File,
    onRequestAnnotate: (noteId: String, imageRef: String) -> Unit,
    onDismiss: () -> Unit,
    onToast: (String) -> Unit
) {
    var cached by remember { mutableStateOf<LightboxSession?>(null) }
    if (session != null) cached = session

    AnimatedVisibility(
        visible = session != null,
        enter = fadeIn(tween(180)),
        exit = fadeOut(tween(150))
    ) {
        val active = cached ?: return@AnimatedVisibility
        if (active.images.isEmpty()) return@AnimatedVisibility
        ImageLightboxContent(
            session = active,
            resolveMediaFile = resolveMediaFile,
            onRequestAnnotate = onRequestAnnotate,
            onDismiss = onDismiss,
            onToast = onToast
        )
    }
}

@Composable
private fun ImageLightboxContent(
    session: LightboxSession,
    resolveMediaFile: (String) -> File,
    onRequestAnnotate: (noteId: String, imageRef: String) -> Unit,
    onDismiss: () -> Unit,
    onToast: (String) -> Unit
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val safeInitial = session.initialIndex.coerceIn(0, (session.images.size - 1).coerceAtLeast(0))
    val pagerState = rememberPagerState(initialPage = safeInitial, pageCount = { session.images.size })
    var showChrome by remember { mutableStateOf(true) }
    var saving by remember { mutableStateOf(false) }

    val savedMsg = sujiString(R.string.tr_lightbox_saved_to_gallery)
    val saveFailedMsg = sujiString(R.string.tr_lightbox_save_failed)
    val localOnlyMsg = sujiString(R.string.tr_lightbox_local_only_annotate)

    BackHandler(onBack = onDismiss)

    val currentSrc = session.images.getOrElse(pagerState.currentPage) { session.images.first() }
    val isCurrentLocal = !AnnotatorSpec.isRemoteImageRef(currentSrc)

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Color.Black.copy(alpha = 0.96f))
    ) {
        HorizontalPager(
            state = pagerState,
            modifier = Modifier.fillMaxSize(),
            beyondViewportPageCount = 1
        ) { page ->
            val src = session.images[page]
            val model: Any = remember(src) {
                if (AnnotatorSpec.isRemoteImageRef(src)) src else resolveMediaFile(src)
            }
            val zoomableState = rememberZoomableState(zoomSpec = ZoomSpec(maxZoomFactor = 5f))
            val imageState = rememberZoomableImageState(zoomableState)
            ZoomableAsyncImage(
                model = model,
                contentDescription = "${page + 1} / ${session.images.size}",
                state = imageState,
                contentScale = ContentScale.Fit,
                onClick = { showChrome = !showChrome },
                modifier = Modifier.fillMaxSize()
            )
        }

        AnimatedVisibility(
            visible = showChrome,
            enter = fadeIn(tween(140)),
            exit = fadeOut(tween(140)),
            modifier = Modifier.align(Alignment.TopCenter)
        ) {
            LightboxTopBar(
                currentIndex = pagerState.currentPage,
                totalCount = session.images.size,
                showAnnotate = session.canAnnotate && session.noteId.isNotBlank(),
                showSave = isCurrentLocal,
                saving = saving,
                onAnnotate = {
                    if (!isCurrentLocal) onToast(localOnlyMsg)
                    else onRequestAnnotate(session.noteId, currentSrc)
                },
                onSave = {
                    if (saving || !isCurrentLocal) return@LightboxTopBar
                    saving = true
                    scope.launch {
                        val file = resolveMediaFile(currentSrc)
                        val ok = SujiMediaExporter.saveLocalImageFileToGallery(
                            context = context,
                            file = file,
                            baseName = file.nameWithoutExtension.ifBlank { "suji_image" }
                        )
                        saving = false
                        onToast(if (ok) savedMsg else saveFailedMsg)
                    }
                },
                onClose = onDismiss
            )
        }

        if (session.images.size > 1) {
            AnimatedVisibility(
                visible = showChrome,
                enter = fadeIn(tween(140)),
                exit = fadeOut(tween(140)),
                modifier = Modifier.align(Alignment.BottomCenter)
            ) {
                Row(
                    modifier = Modifier
                        .navigationBarsPadding()
                        .padding(bottom = 20.dp)
                        .clip(RoundedCornerShape(50))
                        .background(Color.Black.copy(alpha = 0.48f))
                        .padding(horizontal = 10.dp, vertical = 6.dp),
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    val maxDots = session.images.size.coerceAtMost(12)
                    for (i in 0 until maxDots) {
                        val active = i == pagerState.currentPage.coerceAtMost(maxDots - 1)
                        Box(
                            modifier = Modifier
                                .size(if (active) 7.dp else 5.dp)
                                .clip(CircleShape)
                                .background(if (active) Color.White else Color.White.copy(alpha = 0.36f))
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun LightboxTopBar(
    currentIndex: Int,
    totalCount: Int,
    showAnnotate: Boolean,
    showSave: Boolean,
    saving: Boolean,
    onAnnotate: () -> Unit,
    onSave: () -> Unit,
    onClose: () -> Unit
) {
    val fontFamily = LocalSujiFontFamily.current
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .background(
                Brush.verticalGradient(
                    colors = listOf(Color.Black.copy(alpha = 0.68f), Color.Transparent)
                )
            )
            .statusBarsPadding()
            .padding(horizontal = 14.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        Box(
            modifier = Modifier
                .height(30.dp)
                .clip(RoundedCornerShape(50))
                .background(Color.White.copy(alpha = 0.14f))
                .padding(horizontal = 11.dp),
            contentAlignment = Alignment.Center
        ) {
            Text(
                text = "${currentIndex + 1} / $totalCount",
                fontFamily = FontFamily.Monospace,
                fontSize = 12.sp,
                fontWeight = FontWeight.Medium,
                color = Color.White,
                maxLines = 1,
                softWrap = false
            )
        }
        Spacer(Modifier.weight(1f))
        if (showAnnotate) {
            Row(
                modifier = Modifier
                    .height(34.dp)
                    .clip(RoundedCornerShape(50))
                    .background(Color.White.copy(alpha = 0.16f))
                    .clickable(onClick = onAnnotate)
                    .padding(horizontal = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(5.dp)
            ) {
                Icon(Icons.Rounded.Brush, null, tint = Color.White, modifier = Modifier.size(15.dp))
                Text(
                    text = sujiString(R.string.tr_lightbox_annotate),
                    style = sujiTightTextStyle(fontFamily, 12.sp, 14.sp, Color.White, FontWeight.Medium),
                    maxLines = 1,
                    softWrap = false
                )
            }
        }
        if (showSave) {
            Row(
                modifier = Modifier
                    .height(34.dp)
                    .clip(RoundedCornerShape(50))
                    .background(Color.White.copy(alpha = 0.16f))
                    .clickable(enabled = !saving, onClick = onSave)
                    .padding(horizontal = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                Icon(Icons.Rounded.Download, null, tint = Color.White, modifier = Modifier.size(15.dp))
                Text(
                    text = sujiString(R.string.tr_lightbox_save_to_gallery),
                    style = sujiTightTextStyle(fontFamily, 12.sp, 14.sp, Color.White, FontWeight.Medium),
                    maxLines = 1,
                    softWrap = false
                )
            }
        }
        Box(
            modifier = Modifier
                .size(34.dp)
                .clip(CircleShape)
                .background(Color.White.copy(alpha = 0.18f))
                .clickable(onClick = onClose),
            contentAlignment = Alignment.Center
        ) {
            Icon(Icons.Rounded.Close, sujiString(R.string.tr_lightbox_close), tint = Color.White, modifier = Modifier.size(18.dp))
        }
    }
}
