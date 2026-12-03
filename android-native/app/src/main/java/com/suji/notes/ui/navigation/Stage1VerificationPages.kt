package com.suji.notes.ui.navigation

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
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
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.rounded.NoteAdd
import androidx.compose.material.icons.automirrored.rounded.Redo
import androidx.compose.material.icons.automirrored.rounded.Undo
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.CreateNewFolder
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.FilterAlt
import androidx.compose.material.icons.rounded.FolderOpen
import androidx.compose.material.icons.rounded.Info
import androidx.compose.material.icons.rounded.KeyboardArrowUp
import androidx.compose.material.icons.rounded.Mic
import androidx.compose.material.icons.rounded.MoreHoriz
import androidx.compose.material.icons.rounded.PictureInPictureAlt
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material.icons.rounded.Settings
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.suji.notes.R
import com.suji.notes.core.SujiLocaleManager
import com.suji.notes.core.sujiString
import com.suji.notes.ui.design.PaperBackgroundLayer
import com.suji.notes.ui.design.SujiCompactSwitch
import com.suji.notes.ui.design.SujiGlassSurface
import com.suji.notes.ui.design.SujiIconSlot
import com.suji.notes.ui.design.SujiPill
import com.suji.notes.ui.design.SujiSectionCard
import com.suji.notes.ui.design.SujiSegmentedBar
import com.suji.notes.ui.design.SujiSingleLineInput
import com.suji.notes.ui.design.SujiTopBar
import com.suji.notes.ui.state.AppSessionState
import com.suji.notes.ui.theme.LocalSujiColors
import com.suji.notes.ui.theme.MonetEngine
import com.suji.notes.ui.theme.OrientalTagPill
import com.suji.notes.ui.theme.PAPER_THEME_PRESETS
import com.suji.notes.ui.theme.SujiLogo
import com.suji.notes.ui.theme.SujiTokens
import dev.chrisbanes.haze.HazeState
import dev.chrisbanes.haze.hazeSource

/**
 * Stage 0 + Stage 1 真机验收首页沙盒：
 * 集中检阅：双层 Haze 玻璃（零自引用/零双边框）、统一 44dp 顶栏、Logo 长按零横跳涟漪、
 * 真正三语瞬时切换、5 纸色 + 8 矿物莫奈圆珠、1B 分类三键对齐槽、底栏三件套对齐与 Rust JNI 实库读数。
 * Stage 2 开始后由正式 HomeScreen 无缝替换。
 */
@Composable
fun Stage1HomePreview(
    session: AppSessionState,
    visibleNoteCount: Int,
    trustedPeersCount: Int,
    onSelectPaper: (String) -> Unit,
    onSelectThemeMode: (String) -> Unit,
    onSelectTexture: (String) -> Unit,
    onToggleGlass: (Boolean) -> Unit,
    onSelectMonetSeed: (String) -> Unit,
    onResetMonetWallpaper: () -> Unit,
    onSelectLocale: (String) -> Unit,
    onOpenEditorSandbox: () -> Unit,
    onOpenSubpageSandbox: () -> Unit,
    onToast: (String) -> Unit
) {
    val colors = LocalSujiColors.current
    val haptic = LocalHapticFeedback.current
    val bgHaze = remember { HazeState() }
    val dockHaze = remember { HazeState() }

    var searchDemo by remember { mutableStateOf("") }
    var rippleTrigger by remember { mutableIntStateOf(0) }
    val ripple = remember { Animatable(1f) }
    LaunchedEffect(rippleTrigger) {
        if (rippleTrigger > 0) {
            ripple.snapTo(0f)
            ripple.animateTo(1f, tween(420, easing = SujiTokens.EaseOut))
        }
    }

    Box(modifier = Modifier.fillMaxSize()) {
        // 完整内容层（底纹 + 滚动区）作为底部 Dock 的 dockHaze 采样源
        Box(modifier = Modifier.fillMaxSize().hazeSource(dockHaze)) {
            // 独立兄弟背景层作为液态玻璃卡片的 bgHaze 采样源（彻底告别父子自引用！）
            PaperBackgroundLayer(bgHazeState = bgHaze)

            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .statusBarsPadding()
            ) {
                // 统一 44dp 顶栏 + Logo 涟漪用 drawBehind 绘制（严禁改变 24dp 占位引起 10dp 横跳）
                SujiTopBar(
                    left = {
                        Row(
                            modifier = Modifier
                                .clip(RoundedCornerShape(10.dp))
                                .combinedClickable(
                                    onClick = {},
                                    onLongClick = {
                                        haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                                        rippleTrigger++
                                        onToast("Logo 涟漪零横跳验证通过")
                                    }
                                )
                                .padding(horizontal = 4.dp, vertical = 4.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            Box(
                                modifier = Modifier
                                    .size(24.dp)
                                    .drawBehind {
                                        val r = ripple.value
                                        if (r < 0.99f) {
                                            drawCircle(
                                                color = colors.accent.copy(alpha = (1f - r) * 0.55f),
                                                radius = size.minDimension * (0.5f + 0.55f * r),
                                                style = Stroke(width = 2.dp.toPx() * (1f - r * 0.5f))
                                            )
                                        }
                                    },
                                contentAlignment = Alignment.Center
                            ) {
                                SujiLogo(size = 24.dp)
                            }
                            Text(
                                text = sujiString(R.string.tr_about_product_name),
                                fontFamily = FontFamily.Serif,
                                fontWeight = FontWeight.SemiBold,
                                fontSize = 18.sp,
                                color = colors.ink,
                                maxLines = 1,
                                softWrap = false
                            )
                            SujiPill(
                                text = "Stage 1",
                                height = 20.dp,
                                tinted = true
                            )
                        }
                    },
                    right = {
                        SujiIconSlot(Icons.Rounded.DeleteOutline, sujiString(R.string.tr_common_delete), onClick = onOpenSubpageSandbox)
                        SujiIconSlot(Icons.Rounded.Settings, sujiString(R.string.tr_settings_title), onClick = onOpenSubpageSandbox)
                        SujiIconSlot(Icons.Rounded.Info, sujiString(R.string.tr_about_title), onClick = onOpenEditorSandbox)
                    }
                )

                Column(
                    modifier = Modifier
                        .weight(1f)
                        .verticalScroll(rememberScrollState())
                        .padding(horizontal = SujiTokens.PageHorizontalPadding, vertical = 12.dp)
                        .padding(bottom = 84.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    // 1. Stage 0 Rust JNI 实库读数验证卡（玻璃态采样 bgHaze）
                    GlassOrPaperCard(bgHaze = bgHaze, liquidGlass = colors.liquidGlass) {
                        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Text(
                                    text = "Stage 0+1 底座与视觉验机",
                                    fontSize = 14.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    color = colors.ink,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                    modifier = Modifier.weight(1f)
                                )
                                Text(
                                    text = "${session.coreBootMillis}ms",
                                    fontFamily = FontFamily.Monospace,
                                    fontSize = 11.sp,
                                    color = colors.accent,
                                    maxLines = 1,
                                    softWrap = false
                                )
                            }
                            Text(
                                text = "Rust suji-core 已挂载：读取到 ${sujiString(R.string.tr_common_note_count, session.noteCountTotal)}（常规可见 $visibleNoteCount 篇 · 分类 ${session.categories.size} 个 · 已配对 $trustedPeersCount 台）",
                                fontSize = 12.sp,
                                color = colors.inkSoft,
                                lineHeight = 18.sp
                            )
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                SujiPill(
                                    text = "测试编辑页顶栏对齐",
                                    filled = true,
                                    onClick = onOpenEditorSandbox
                                )
                                SujiPill(
                                    text = "测试子页滑返动效",
                                    tinted = true,
                                    onClick = onOpenSubpageSandbox
                                )
                            }
                        }
                    }

                    // 2. 真实三语瞬切 + 纸色 / 莫奈 / 帘纹 / 液态玻璃验机卡
                    SujiSectionCard(
                        title = sujiString(R.string.tr_settings_title),
                        subtitle = "${session.locale} · ${colors.paperThemeId}"
                    ) {
                        SujiSegmentedBar(
                            options = listOf(
                                SujiLocaleManager.ZH_CN to "简体中文",
                                SujiLocaleManager.ZH_HK to "繁體中文",
                                SujiLocaleManager.EN_US to "English"
                            ),
                            selected = session.locale,
                            onSelect = onSelectLocale
                        )
                        Spacer(Modifier.height(10.dp))
                        SujiSegmentedBar(
                            options = listOf("light" to "浅色", "dark" to "深色", "system" to "跟随系统"),
                            selected = session.themeMode,
                            onSelect = onSelectThemeMode
                        )
                        Spacer(Modifier.height(10.dp))
                        SujiSegmentedBar(
                            options = listOf("off" to "无纹", "subtle" to "轻雅帘纹", "rich" to "古雅宣纹"),
                            selected = session.paperTexture,
                            onSelect = onSelectTexture
                        )
                        Spacer(Modifier.height(10.dp))

                        // 3×2 纸色胶囊网格（单行对齐零裁切）
                        PAPER_THEME_PRESETS.chunked(3).forEach { rowItems ->
                            Row(
                                modifier = Modifier.fillMaxWidth().padding(vertical = 3.dp),
                                horizontalArrangement = Arrangement.spacedBy(7.dp)
                            ) {
                                rowItems.forEach { preset ->
                                    val selected = session.paperThemeId == preset.id
                                    val dotColor = if (preset.id == "monet") {
                                        MonetEngine.buildPalette(session.monetSeedHex, colors.isDark).accent
                                    } else {
                                        MonetEngine.hexToColor(preset.accentHex)
                                    }
                                    Row(
                                        modifier = Modifier
                                            .weight(1f)
                                            .height(34.dp)
                                            .clip(RoundedCornerShape(10.dp))
                                            .background(if (selected) colors.accentMist else colors.paperWarm.copy(alpha = 0.72f))
                                            .border(
                                                width = if (selected) 1.dp else 0.6.dp,
                                                color = if (selected) colors.accent else colors.paperDeep.copy(alpha = 0.65f),
                                                shape = RoundedCornerShape(10.dp)
                                            )
                                            .clickable { onSelectPaper(preset.id) }
                                            .padding(horizontal = 8.dp),
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(6.dp)
                                    ) {
                                        Box(
                                            modifier = Modifier
                                                .size(11.dp)
                                                .clip(CircleShape)
                                                .background(dotColor)
                                        )
                                        Text(
                                            text = preset.name,
                                            fontSize = 11.5.sp,
                                            fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
                                            color = if (selected) colors.accent else colors.inkSoft,
                                            maxLines = 1,
                                            softWrap = false,
                                            overflow = TextOverflow.Ellipsis
                                        )
                                    }
                                }
                            }
                        }

                        if (session.paperThemeId == "monet") {
                            Spacer(Modifier.height(8.dp))
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Text("东方雅色 · 矿物圆珠", fontSize = 11.5.sp, color = colors.inkSoft)
                                SujiPill(
                                    text = "重刷壁纸色",
                                    icon = Icons.Rounded.Refresh,
                                    height = 26.dp,
                                    tinted = true,
                                    onClick = onResetMonetWallpaper
                                )
                            }
                            Spacer(Modifier.height(8.dp))
                            MonetEngine.DESIGNER_PRESETS.chunked(4).forEach { beadRow ->
                                Row(
                                    modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp),
                                    horizontalArrangement = Arrangement.SpaceEvenly
                                ) {
                                    beadRow.forEach { bead ->
                                        val isCur = session.monetSeedHex.equals(bead.hex, ignoreCase = true)
                                        Column(
                                            horizontalAlignment = Alignment.CenterHorizontally,
                                            verticalArrangement = Arrangement.spacedBy(3.dp),
                                            modifier = Modifier
                                                .weight(1f)
                                                .clip(RoundedCornerShape(10.dp))
                                                .clickable { onSelectMonetSeed(bead.hex) }
                                                .padding(vertical = 3.dp)
                                        ) {
                                            Box(
                                                modifier = Modifier
                                                    .size(28.dp)
                                                    .clip(CircleShape)
                                                    .background(MonetEngine.hexToColor(bead.hex))
                                                    .border(
                                                        width = if (isCur) 2.dp else 0.8.dp,
                                                        color = if (isCur) colors.ink else Color.White.copy(alpha = 0.65f),
                                                        shape = CircleShape
                                                    )
                                            )
                                            Text(
                                                text = bead.name,
                                                fontSize = 10.5.sp,
                                                color = if (isCur) colors.accent else colors.inkFaint,
                                                maxLines = 1,
                                                softWrap = false
                                            )
                                        }
                                    }
                                }
                            }
                        }

                        Spacer(Modifier.height(10.dp))
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text("液态玻璃卡片（双层 Haze）", fontSize = 12.5.sp, fontWeight = FontWeight.Medium, color = colors.ink)
                                Text("采用 38×22dp 极简紧凑开关，卡片仅采样宣纸背景层", fontSize = 11.sp, color = colors.inkFaint)
                            }
                            SujiCompactSwitch(checked = session.liquidGlassCards, onCheckedChange = onToggleGlass)
                        }
                    }

                    // 3. 1B 分类三键像素级对齐槽 + 印签胶囊预览
                    SujiSectionCard(title = "像素级对齐对照检验", subtitle = "1B 26dp 槽 · 东方印签") {
                        listOf("交易笔记" to 12, "交易笔记/基础课程" to 4, "日常随笔" to 28).forEachIndexed { idx, (name, cnt) ->
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .height(34.dp)
                                    .padding(start = if (idx == 1) 14.dp else 0.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Row(
                                    modifier = Modifier.weight(1f),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                                ) {
                                    Icon(Icons.Rounded.FolderOpen, null, tint = colors.accent, modifier = Modifier.size(15.dp))
                                    Text(
                                        text = name.substringAfterLast('/'),
                                        fontSize = 13.sp,
                                        color = colors.ink,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                    Text(
                                        text = "$cnt",
                                        fontFamily = FontFamily.Monospace,
                                        fontSize = 10.sp,
                                        color = colors.inkFaint,
                                        maxLines = 1,
                                        softWrap = false
                                    )
                                }
                                Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                                    SujiIconSlot(Icons.AutoMirrored.Rounded.NoteAdd, "新建笔记", {}, slotWidth = SujiTokens.CategoryActionSlotSize, slotHeight = SujiTokens.CategoryActionSlotSize, iconSize = 14.dp)
                                    SujiIconSlot(Icons.Rounded.CreateNewFolder, "新建子分类", {}, slotWidth = SujiTokens.CategoryActionSlotSize, slotHeight = SujiTokens.CategoryActionSlotSize, iconSize = 14.dp)
                                    SujiIconSlot(Icons.Rounded.FilterAlt, "只看此分类", {}, slotWidth = SujiTokens.CategoryActionSlotSize, slotHeight = SujiTokens.CategoryActionSlotSize, iconSize = 14.dp, active = idx == 0)
                                }
                            }
                        }
                        Spacer(Modifier.height(8.dp))
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            OrientalTagPill("复盘", count = 8, active = true)
                            OrientalTagPill("灵感/产品", count = 5)
                            OrientalTagPill("待办", count = 3)
                        }
                    }
                }
            }
        }

        // 底部三件套液态玻璃交互舱（验证 CircleShape 与胶囊无 22dp 双重描边、搜索垂直居中对齐）
        Row(
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .fillMaxWidth()
                .navigationBarsPadding()
                .padding(horizontal = SujiTokens.DockHorizontalMargin, vertical = SujiTokens.DockBottomMargin),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(9.dp)
        ) {
            SujiGlassSurface(
                hazeState = dockHaze,
                shape = RoundedCornerShape(24.dp),
                elevation = 8.dp,
                modifier = Modifier.weight(1f).height(SujiTokens.DockHeight)
            ) {
                Row(
                    modifier = Modifier.fillMaxSize().padding(start = 13.dp, end = 6.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Icon(Icons.Rounded.Search, null, tint = colors.inkFaint, modifier = Modifier.size(16.dp))
                    Spacer(Modifier.width(7.dp))
                    SujiSingleLineInput(
                        value = searchDemo,
                        onValueChange = { searchDemo = it },
                        placeholder = "搜索笔记或 #标签…",
                        modifier = Modifier.weight(1f)
                    )
                    Box(Modifier.padding(horizontal = 5.dp).width(0.8.dp).height(18.dp).background(colors.paperDeep))
                    SujiPill(text = "分类", icon = Icons.Rounded.FolderOpen, height = 30.dp, onClick = onOpenSubpageSandbox)
                }
            }

            SujiGlassSurface(
                hazeState = dockHaze,
                shape = CircleShape,
                elevation = 8.dp,
                modifier = Modifier.size(SujiTokens.DockHeight).clickable { onToast("真圆形单层玻璃棱线验证") }
            ) {
                Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    Icon(Icons.Rounded.Mic, "快速录音", tint = colors.accent, modifier = Modifier.size(20.dp))
                }
            }

            Row(
                modifier = Modifier
                    .height(SujiTokens.DockHeight)
                    .clip(RoundedCornerShape(24.dp))
                    .background(Brush.linearGradient(listOf(colors.accentLight, colors.accent)))
                    .border(0.7.dp, Color.White.copy(alpha = 0.25f), RoundedCornerShape(24.dp)),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Box(
                    modifier = Modifier.clickable(onClick = onOpenEditorSandbox).padding(start = 13.dp, end = 9.dp),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(Icons.Rounded.Add, "新建", tint = colors.onAccent, modifier = Modifier.size(21.dp))
                }
                Box(Modifier.width(0.8.dp).height(20.dp).background(colors.onAccent.copy(alpha = 0.28f)))
                Box(
                    modifier = Modifier.clickable(onClick = onOpenSubpageSandbox).padding(start = 6.dp, end = 9.dp),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(Icons.Rounded.KeyboardArrowUp, "更多", tint = colors.onAccent, modifier = Modifier.size(18.dp))
                }
            }
        }
    }
}

@Composable
private fun GlassOrPaperCard(
    bgHaze: HazeState,
    liquidGlass: Boolean,
    content: @Composable () -> Unit
) {
    val colors = LocalSujiColors.current
    if (liquidGlass) {
        SujiGlassSurface(
            hazeState = bgHaze,
            shape = RoundedCornerShape(SujiTokens.CardRadiusGlass),
            modifier = Modifier.fillMaxWidth()
        ) {
            Box(Modifier.fillMaxWidth().padding(14.dp)) { content() }
        }
    } else {
        val shape = RoundedCornerShape(SujiTokens.CardRadiusNormal)
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .clip(shape)
                .background(colors.cardSurface)
                .border(0.65.dp, colors.paperDeep.copy(alpha = 0.60f), shape)
                .padding(14.dp)
        ) { content() }
    }
}

@Composable
fun Stage1EditorBarSandbox(
    onBack: () -> Unit,
    onToast: (String) -> Unit
) {
    val colors = LocalSujiColors.current
    var previewMode by remember { mutableStateOf(false) }

    Box(modifier = Modifier.fillMaxSize()) {
        PaperBackgroundLayer()
        Column(modifier = Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding()) {
            // 压力测试：7 个元素同处 44dp 顶栏，左侧自动截断、右侧绝不竖排换行或裁切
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
                        text = "• ${sujiString(R.string.tr_common_save)}",
                        fontSize = 10.5.sp,
                        color = colors.inkGhost,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                },
                right = {
                    SujiIconSlot(Icons.AutoMirrored.Rounded.Undo, "撤销", { onToast("Undo") }, slotWidth = 30.dp, slotHeight = 30.dp, iconSize = 16.dp)
                    SujiIconSlot(Icons.AutoMirrored.Rounded.Redo, "重做", { onToast("Redo") }, slotWidth = 30.dp, slotHeight = 30.dp, iconSize = 16.dp)
                    SujiPill(text = "悬浮球", icon = Icons.Rounded.PictureInPictureAlt, height = 28.dp, tinted = true, onClick = { onToast("收起悬浮球") })
                    Spacer(Modifier.width(2.dp))
                    SujiPill(
                        text = if (previewMode) "编辑" else "预览",
                        height = 28.dp,
                        filled = !previewMode,
                        tinted = previewMode,
                        onClick = { previewMode = !previewMode }
                    )
                    SujiIconSlot(Icons.Rounded.MoreHoriz, "更多", { onToast("更多菜单") }, slotWidth = 30.dp, slotHeight = 30.dp, iconSize = 18.dp)
                }
            )
            Column(
                modifier = Modifier.fillMaxSize().padding(horizontal = SujiTokens.EditorHorizontalPadding, vertical = 16.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Text("编辑页顶栏防错位压测 & 左右滑返", fontSize = 20.sp, fontWeight = FontWeight.SemiBold, color = colors.ink)
                Text(
                    text = "请在真机任意位置单指左滑或右滑返回首页，感受：\n1. 外层静止坐标系零抖动跟手平移；\n2. 底层主页 0.968→1.0 景深缩放与暗幕 0 重组顺滑淡出；\n3. 顶栏 7 控件在 44dp 内严丝合缝、无折行、无裁切。",
                    fontSize = 13.5.sp,
                    color = colors.inkSoft,
                    lineHeight = 22.sp
                )
            }
        }
    }
}

@Composable
fun Stage1SubpageSandbox(
    session: AppSessionState,
    onBack: () -> Unit,
    onToggleGlass: (Boolean) -> Unit,
    onSelectLocale: (String) -> Unit,
    onToast: (String) -> Unit
) {
    val colors = LocalSujiColors.current
    Box(modifier = Modifier.fillMaxSize()) {
        PaperBackgroundLayer()
        Column(modifier = Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding()) {
            SujiTopBar(
                left = {
                    Text(sujiString(R.string.tr_settings_title), fontSize = 15.sp, fontWeight = FontWeight.Medium, color = colors.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                },
                right = {
                    SujiIconSlot(Icons.Rounded.Close, "关闭", onClick = onBack)
                }
            )
            Column(
                modifier = Modifier.fillMaxSize().padding(SujiTokens.PageHorizontalPadding),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                SujiSectionCard(title = "子页滑返与三语联动验证", subtitle = "左/右滑均可返回") {
                    SujiSegmentedBar(
                        options = listOf(
                            SujiLocaleManager.ZH_CN to "简体中文",
                            SujiLocaleManager.ZH_HK to "繁體中文",
                            SujiLocaleManager.EN_US to "English"
                        ),
                        selected = session.locale,
                        onSelect = {
                            onSelectLocale(it)
                            onToast("Locale -> $it")
                        }
                    )
                    Spacer(Modifier.height(10.dp))
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text("液态玻璃模式", fontSize = 13.sp, color = colors.ink, modifier = Modifier.weight(1f))
                        SujiCompactSwitch(checked = session.liquidGlassCards, onCheckedChange = onToggleGlass)
                    }
                }
            }
        }
    }
}
