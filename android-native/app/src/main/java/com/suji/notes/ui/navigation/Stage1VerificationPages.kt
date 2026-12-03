package com.suji.notes.ui.navigation

import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowLeft
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Lock
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.suji.notes.R
import com.suji.notes.core.Note
import com.suji.notes.core.SujiLocaleManager
import com.suji.notes.core.SujiRepository
import com.suji.notes.core.sujiString
import com.suji.notes.ui.design.PaperBackgroundLayer
import com.suji.notes.ui.design.SujiCompactSwitch
import com.suji.notes.ui.design.SujiIconSlot
import com.suji.notes.ui.design.SujiPill
import com.suji.notes.ui.design.SujiSectionCard
import com.suji.notes.ui.design.SujiSegmentedBar
import com.suji.notes.ui.design.SujiTopBar
import com.suji.notes.ui.home.NoteDisplayUtils
import com.suji.notes.ui.state.AppSessionState
import com.suji.notes.ui.state.AppSessionViewModel
import com.suji.notes.ui.state.SujiRoute
import com.suji.notes.ui.theme.LocalSujiColors
import com.suji.notes.ui.theme.MonetEngine
import com.suji.notes.ui.theme.OrientalTagPill
import com.suji.notes.ui.theme.PAPER_THEME_PRESETS
import com.suji.notes.ui.theme.SujiTokens

/**
 * Stage 2 临时真实笔记预览页（Stage 3 将整体替换为双引擎 Markdown / PlainNote 编辑器）：
 * 从 Rust 核心读取真实笔记内容展示，验证瀑布流/目录树/悬浮球「全屏编辑」跳转与空白草稿退出清理。
 */
@Composable
fun Stage2NotePreviewStub(
    route: SujiRoute.Editor,
    repo: SujiRepository,
    onBack: () -> Unit,
    onToast: (String) -> Unit
) {
    val colors = LocalSujiColors.current
    var loadedNote by remember(route.noteId) { mutableStateOf<Note?>(null) }

    LaunchedEffect(route.noteId) {
        if (route.noteId.isNotBlank()) {
            loadedNote = repo.getNote(route.noteId).getOrNull()
        } else {
            loadedNote = null
        }
    }

    val isPlain = loadedNote?.isPlain ?: (route.draftKind == "plain")
    Box(modifier = Modifier.fillMaxSize()) {
        PaperBackgroundLayer()
        Column(modifier = Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding()) {
            SujiTopBar(
                horizontalPadding = 8.dp,
                left = {
                    Row(
                        modifier = Modifier
                            .height(34.dp)
                            .clip(RoundedCornerShape(50))
                            .clickable(onClick = onBack)
                            .padding(start = 2.dp, end = 6.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Icon(Icons.AutoMirrored.Rounded.KeyboardArrowLeft, "返回", tint = colors.accent, modifier = Modifier.size(20.dp))
                        Text("笔记", fontSize = 14.sp, fontWeight = FontWeight.Medium, color = colors.accent, maxLines = 1, softWrap = false)
                    }
                    Text(
                        text = "• ${if (isPlain) "普通笔记" else "Markdown"}",
                        fontSize = 10.5.sp,
                        color = colors.inkGhost,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                },
                right = {
                    SujiPill(
                        text = "Stage 3 编辑器",
                        height = 26.dp,
                        tinted = true,
                        onClick = { onToast("双引擎编辑器将在 Stage 3 接入") }
                    )
                }
            )

            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .verticalScroll(rememberScrollState())
                    .padding(horizontal = SujiTokens.EditorHorizontalPadding, vertical = 16.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                if (route.isUnsavedDraft) {
                    Text(
                        text = "新建空白草稿",
                        fontSize = 20.sp,
                        fontWeight = FontWeight.Bold,
                        color = colors.ink
                    )
                    Text(
                        text = "${route.draftCategory.ifBlank { "未分类" }} · ${if (route.draftInVault) "暗匣 · " else ""}未落盘草稿",
                        fontFamily = FontFamily.Monospace,
                        fontSize = 11.sp,
                        color = colors.inkGhost
                    )
                    Text(
                        text = "纯内存草稿：在输入真实内容前绝不写入磁盘、绝不进入瀑布流、绝不触发局域网同步（彻底告别「未命名笔记」和退出闪现「无标题笔记」）。Stage 3 将接入完整双引擎编辑器。",
                        fontSize = 14.sp,
                        lineHeight = 23.sp,
                        color = colors.inkSoft
                    )
                } else {
                    val note = loadedNote
                    Text(
                        text = note?.title?.ifBlank { sujiString(R.string.tr_common_untitled_note) } ?: "加载中…",
                        fontSize = 20.sp,
                        fontWeight = FontWeight.Bold,
                        color = colors.ink
                    )
                    if (note != null) {
                        Text(
                            text = "${note.category.ifBlank { "未分类" }} · ${NoteDisplayUtils.formatShortDate(note.updatedAt)} · ${sujiString(R.string.tr_common_word_count, note.wordCount)}",
                            fontFamily = FontFamily.Monospace,
                            fontSize = 11.sp,
                            color = colors.inkGhost
                        )
                        if (note.tags.isNotEmpty()) {
                            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                note.tags.take(5).forEach { OrientalTagPill(tag = it, compact = true) }
                            }
                        }
                        Text(
                            text = note.content.ifBlank { "（空白内容）" },
                            fontSize = 14.sp,
                            lineHeight = 23.sp,
                            color = colors.inkSoft
                        )
                    }
                }
            }
        }
    }
}

/**
 * Stage 2 临时子页沙盒（Stage 4 将拆分为完整模块化设置页 / 回收站 / 关于页，随后整体删除本文件）：
 * 保留外观/纸色/莫奈/液态玻璃/三语/悬浮球/暗匣顶栏锁/修改 PIN 开关，方便真机完整验收 Stage 2。
 */
@Composable
fun Stage2SubpageSandbox(
    route: SujiRoute,
    session: AppSessionState,
    vm: AppSessionViewModel,
    onBack: () -> Unit
) {
    val colors = LocalSujiColors.current
    val context = LocalContext.current

    val pageTitle = when (route) {
        SujiRoute.Trash -> "回收站"
        SujiRoute.About -> sujiString(R.string.tr_about_title)
        else -> sujiString(R.string.tr_settings_title)
    }

    Box(modifier = Modifier.fillMaxSize()) {
        PaperBackgroundLayer()
        Column(modifier = Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding()) {
            SujiTopBar(
                left = {
                    Text(pageTitle, fontSize = 15.sp, fontWeight = FontWeight.Medium, color = colors.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                },
                right = {
                    SujiIconSlot(Icons.Rounded.Close, "关闭", onClick = onBack)
                }
            )
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .verticalScroll(rememberScrollState())
                    .padding(SujiTokens.PageHorizontalPadding),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                if (route != SujiRoute.Settings) {
                    SujiSectionCard(title = pageTitle, subtitle = "Stage 4 完整实现") {
                        Text(
                            text = if (route == SujiRoute.Trash) {
                                "回收站列表、批量恢复与彻底清空将在 Stage 4 完整接入；当前可验证 1:1 零抖动滑返手势。"
                            } else {
                                "素记 Suji v4.0.0（Stage 2 正式首页预览版）· 纯原生 Compose + Rust suji-core。"
                            },
                            fontSize = 12.5.sp,
                            color = colors.inkSoft,
                            lineHeight = 19.sp
                        )
                    }
                    return@Column
                }

                SujiSectionCard(title = "纸色、莫奈与三语", subtitle = "${session.locale} · ${colors.paperThemeId}") {
                    SujiSegmentedBar(
                        options = listOf(SujiLocaleManager.ZH_CN to "简体中文", SujiLocaleManager.ZH_HK to "繁體中文", SujiLocaleManager.EN_US to "English"),
                        selected = session.locale,
                        onSelect = vm.appearance::setLocale
                    )
                    Spacer(Modifier.height(9.dp))
                    SujiSegmentedBar(
                        options = listOf("light" to "浅色", "dark" to "深色", "system" to "跟随系统"),
                        selected = session.themeMode,
                        onSelect = vm.appearance::setThemeMode
                    )
                    Spacer(Modifier.height(9.dp))
                    SujiSegmentedBar(
                        options = listOf("off" to "无纹", "subtle" to "轻雅帘纹", "rich" to "古雅宣纹"),
                        selected = session.paperTexture,
                        onSelect = vm.appearance::setPaperTexture
                    )
                    Spacer(Modifier.height(9.dp))
                    PAPER_THEME_PRESETS.chunked(3).forEach { rowItems ->
                        Row(modifier = Modifier.fillMaxWidth().padding(vertical = 3.dp), horizontalArrangement = Arrangement.spacedBy(7.dp)) {
                            rowItems.forEach { preset ->
                                val selected = session.paperThemeId == preset.id
                                val dot = if (preset.id == "monet") MonetEngine.buildPalette(session.monetSeedHex, colors.isDark).accent else MonetEngine.hexToColor(preset.accentHex)
                                Row(
                                    modifier = Modifier
                                        .weight(1f)
                                        .height(32.dp)
                                        .clip(RoundedCornerShape(9.dp))
                                        .background(if (selected) colors.accentMist else colors.paperWarm.copy(alpha = 0.72f))
                                        .border(if (selected) 1.dp else 0.6.dp, if (selected) colors.accent else colors.paperDeep.copy(alpha = 0.65f), RoundedCornerShape(9.dp))
                                        .clickable { vm.appearance.setPaperTheme(preset.id) }
                                        .padding(horizontal = 8.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                                ) {
                                    Box(Modifier.size(10.dp).clip(CircleShape).background(dot))
                                    Text(preset.name, fontSize = 11.5.sp, color = if (selected) colors.accent else colors.inkSoft, maxLines = 1, softWrap = false)
                                }
                            }
                        }
                    }
                    if (session.paperThemeId == "monet") {
                        Spacer(Modifier.height(8.dp))
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                            Text("东方雅色 · 矿物圆珠", fontSize = 11.5.sp, color = colors.inkSoft)
                            SujiPill(
                                text = "重刷壁纸色",
                                icon = Icons.Rounded.Refresh,
                                height = 25.dp,
                                tinted = true,
                                onClick = { vm.appearance.resetMonetToWallpaper { hex -> vm.showToast("已提取壁纸色 $hex") } }
                            )
                        }
                        Spacer(Modifier.height(6.dp))
                        MonetEngine.DESIGNER_PRESETS.chunked(4).forEach { row ->
                            Row(modifier = Modifier.fillMaxWidth().padding(vertical = 3.dp), horizontalArrangement = Arrangement.SpaceEvenly) {
                                row.forEach { bead ->
                                    val cur = session.monetSeedHex.equals(bead.hex, ignoreCase = true)
                                    Column(
                                        horizontalAlignment = Alignment.CenterHorizontally,
                                        modifier = Modifier.weight(1f).clip(RoundedCornerShape(8.dp)).clickable { vm.appearance.setManualMonetSeed(bead.hex) }.padding(vertical = 2.dp)
                                    ) {
                                        Box(Modifier.size(26.dp).clip(CircleShape).background(MonetEngine.hexToColor(bead.hex)).border(if (cur) 2.dp else 0.8.dp, if (cur) colors.ink else Color.White.copy(alpha = 0.65f), CircleShape))
                                        Text(bead.name, fontSize = 10.sp, color = if (cur) colors.accent else colors.inkFaint, maxLines = 1, softWrap = false)
                                    }
                                }
                            }
                        }
                    }
                    Spacer(Modifier.height(9.dp))
                    ToggleLine("液态玻璃卡片（双层 Haze + 棱镜折射）", session.liquidGlassCards, vm.appearance::setLiquidGlassCards)
                }

                SujiSectionCard(title = "暗匣、悬浮球与新建偏好", subtitle = "Stage 2 联调开关") {
                    ToggleLine("顶栏显示暗匣快捷微锁", session.showVaultTopbarButton, vm.appearance::setShowVaultTopbarButton)
                    Spacer(Modifier.height(9.dp))
                    Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
                        Text("暗匣 PIN 码", fontSize = 12.5.sp, color = colors.ink)
                        SujiPill(
                            text = if (session.config.vaultPinHash.isNotBlank()) "修改 PIN 码" else "设置 PIN 码",
                            icon = Icons.Rounded.Lock,
                            height = 28.dp,
                            tinted = true,
                            onClick = vm::requestChangeVaultPin
                        )
                    }
                    Spacer(Modifier.height(9.dp))
                    ToggleLine("全局悬浮速记球", session.floatingBubbleEnabled) { next ->
                        val ok = vm.toggleFloatingBubble(next)
                        if (!ok && next) {
                            vm.showToast("请先授予悬浮窗显示权限")
                            runCatching {
                                context.startActivity(
                                    Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:${context.packageName}"))
                                )
                            }
                        }
                    }
                    Spacer(Modifier.height(9.dp))
                    SujiSegmentedBar(
                        options = listOf("markdown" to "默认 Markdown", "plain" to "默认普通笔记"),
                        selected = session.defaultNoteKind,
                        onSelect = vm.appearance::setDefaultNoteKind
                    )
                }
            }
        }
    }
}

@Composable
private fun ToggleLine(label: String, checked: Boolean, onToggle: (Boolean) -> Unit) {
    val colors = LocalSujiColors.current
    Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(label, fontSize = 12.5.sp, color = colors.ink, modifier = Modifier.weight(1f))
        SujiCompactSwitch(checked = checked, onCheckedChange = onToggle)
    }
}
