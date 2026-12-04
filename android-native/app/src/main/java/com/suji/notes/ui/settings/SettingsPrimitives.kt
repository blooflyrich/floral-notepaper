package com.suji.notes.ui.settings

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.KeyboardArrowDown
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.suji.notes.ui.design.SujiCompactSwitch
import com.suji.notes.ui.design.SujiPill
import com.suji.notes.ui.home.sujiTightTextStyle
import com.suji.notes.ui.theme.LocalSujiColors
import com.suji.notes.ui.theme.LocalSujiFontFamily
import com.suji.notes.ui.theme.SujiTokens
import kotlin.math.roundToInt

/**
 * 设置页专用开关行（严格复用 38×22dp `SujiCompactSwitch` + 光学居中文本）。
 */
@Composable
fun SettingsToggleRow(
    label: String,
    checked: Boolean,
    onCheckedChange: (Boolean) -> Unit,
    modifier: Modifier = Modifier,
    hint: String = "",
    enabled: Boolean = true
) {
    val colors = LocalSujiColors.current
    val fontFamily = LocalSujiFontFamily.current
    val shape = RoundedCornerShape(11.dp)

    Column(
        modifier = modifier
            .fillMaxWidth()
            .clip(shape)
            .background(colors.paper.copy(alpha = 0.65f))
            .border(0.6.dp, colors.paperDeep.copy(alpha = 0.45f), shape)
            .clickable(enabled = enabled, role = Role.Switch) { onCheckedChange(!checked) }
            .padding(horizontal = 11.dp, vertical = 9.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp)
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Text(
                text = label,
                style = sujiTightTextStyle(fontFamily, 12.5.sp, 17.sp, colors.inkSoft, FontWeight.Medium),
                modifier = Modifier.weight(1f)
            )
            SujiCompactSwitch(
                checked = checked,
                onCheckedChange = onCheckedChange,
                enabled = enabled
            )
        }
        if (hint.isNotBlank()) {
            Text(
                text = hint,
                fontSize = 10.5.sp,
                lineHeight = 15.sp,
                color = colors.inkGhost
            )
        }
    }
}

/**
 * 防侧滑返回抢占的竹青精致滑动条行（在 `PointerEventPass.Main` 消费横向手势，彻底避让 `SujiSwipeBackContainer`）。
 */
@Composable
fun SettingsSliderRow(
    label: String,
    value: Float,
    valueRange: ClosedFloatingPointRange<Float>,
    formattedValue: String,
    onValueChange: (Float) -> Unit,
    modifier: Modifier = Modifier
) {
    val colors = LocalSujiColors.current
    val fontFamily = LocalSujiFontFamily.current
    val shape = RoundedCornerShape(11.dp)

    Row(
        modifier = modifier
            .fillMaxWidth()
            .heightIn(min = 38.dp)
            .clip(shape)
            .background(colors.paper.copy(alpha = 0.65f))
            .border(0.6.dp, colors.paperDeep.copy(alpha = 0.45f), shape)
            .padding(horizontal = 11.dp, vertical = 5.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        Text(
            text = label,
            style = sujiTightTextStyle(fontFamily, 11.5.sp, 15.sp, colors.inkFaint, FontWeight.Medium),
            maxLines = 1,
            softWrap = false,
            modifier = Modifier.widthIn(min = 42.dp)
        )
        SettingsLinearTrackSlider(
            value = value,
            valueRange = valueRange,
            onValueChange = onValueChange,
            trackBrush = null,
            thumbColor = colors.accent,
            modifier = Modifier.weight(1f)
        )
        Text(
            text = formattedValue,
            style = sujiTightTextStyle(FontFamily.Monospace, 11.sp, 14.sp, colors.inkSoft, FontWeight.Medium),
            maxLines = 1,
            softWrap = false,
            modifier = Modifier.widthIn(min = 40.dp)
        )
    }
}

/**
 * 连续光谱滑动条（供莫奈色相/浓淡调色台与通用滑块共用，消费按压与拖动事件，绝不误触左滑返回）。
 */
@Composable
fun SettingsLinearTrackSlider(
    value: Float,
    valueRange: ClosedFloatingPointRange<Float>,
    onValueChange: (Float) -> Unit,
    trackBrush: Brush?,
    thumbColor: Color,
    modifier: Modifier = Modifier,
    trackHeightDp: Float = 4f
) {
    val colors = LocalSujiColors.current
    val density = LocalDensity.current
    val latestOnChange by rememberUpdatedState(onValueChange)
    val latestRange by rememberUpdatedState(valueRange)
    var widthPx by remember { mutableIntStateOf(1) }

    val span = (valueRange.endInclusive - valueRange.start).coerceAtLeast(0.0001f)
    val fraction = ((value - valueRange.start) / span).coerceIn(0f, 1f)
    val thumbSize = if (trackBrush != null) 18.dp else 15.dp
    val thumbPx = with(density) { thumbSize.toPx() }

    fun dispatchPosition(x: Float) {
        val usable = (widthPx.toFloat() - thumbPx).coerceAtLeast(1f)
        val f = ((x - thumbPx * 0.5f) / usable).coerceIn(0f, 1f)
        val r = latestRange
        latestOnChange(r.start + f * (r.endInclusive - r.start))
    }

    Box(
        modifier = modifier
            .height(28.dp)
            .onSizeChanged { widthPx = it.width.coerceAtLeast(1) }
            .pointerInput(Unit) {
                awaitEachGesture {
                    val down = awaitFirstDown(requireUnconsumed = false)
                    down.consume()
                    dispatchPosition(down.position.x)
                    while (true) {
                        val event = awaitPointerEvent(PointerEventPass.Main)
                        val active = event.changes.firstOrNull { it.pressed } ?: break
                        active.consume()
                        dispatchPosition(active.position.x)
                    }
                }
            },
        contentAlignment = Alignment.CenterStart
    ) {
        val trackShape = RoundedCornerShape(50)
        if (trackBrush != null) {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(trackHeightDp.dp)
                    .clip(trackShape)
                    .background(trackBrush)
            )
        } else {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(trackHeightDp.dp)
                    .clip(trackShape)
                    .background(colors.paperDeep.copy(alpha = 0.72f))
            ) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth(fraction)
                        .height(trackHeightDp.dp)
                        .clip(trackShape)
                        .background(colors.accent)
                )
            }
        }
        val travel = (widthPx.toFloat() - thumbPx).coerceAtLeast(0f)
        Box(
            modifier = Modifier
                .offset { IntOffset((travel * fraction).roundToInt(), 0) }
                .size(thumbSize)
                .shadow(2.5.dp, CircleShape, spotColor = Color.Black.copy(alpha = 0.25f))
                .clip(CircleShape)
                .background(thumbColor)
                .border(1.8.dp, Color.White, CircleShape)
        )
    }
}

/**
 * 左可收缩说明 + 右不可压缩胶囊的操作行（严格遵循 DEV_NOTES 第 5 条横向防挤压铁律）。
 */
@Composable
fun SettingsActionRow(
    title: String,
    subtitle: String,
    buttonText: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    buttonFilled: Boolean = false,
    buttonTinted: Boolean = false,
    buttonBorderColor: Color? = null,
    enabled: Boolean = true
) {
    val colors = LocalSujiColors.current
    val fontFamily = LocalSujiFontFamily.current

    Row(
        modifier = modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        Column(
            modifier = Modifier.weight(1f),
            verticalArrangement = Arrangement.spacedBy(2.dp)
        ) {
            Text(
                text = title,
                style = sujiTightTextStyle(fontFamily, 12.sp, 16.sp, colors.inkSoft, FontWeight.Medium),
                maxLines = 2,
                overflow = TextOverflow.Ellipsis
            )
            if (subtitle.isNotBlank()) {
                Text(
                    text = subtitle,
                    fontSize = 10.5.sp,
                    lineHeight = 15.sp,
                    color = colors.inkGhost
                )
            }
        }
        SujiPill(
            text = buttonText,
            height = 29.dp,
            filled = buttonFilled,
            tinted = buttonTinted,
            borderColor = buttonBorderColor,
            onClick = if (enabled) onClick else null
        )
    }
}

/**
 * 折叠子卡片容器（自定义背景图、莫奈自由调色台等场景共用）。
 */
@Composable
fun SettingsExpandableBox(
    title: String,
    badge: String,
    badgeActive: Boolean,
    expanded: Boolean,
    onToggle: () -> Unit,
    modifier: Modifier = Modifier,
    content: @Composable ColumnScope.() -> Unit
) {
    val colors = LocalSujiColors.current
    val fontFamily = LocalSujiFontFamily.current
    val shape = RoundedCornerShape(12.dp)
    val arrowRot by animateFloatAsState(
        targetValue = if (expanded) 180f else 0f,
        animationSpec = tween(180, easing = SujiTokens.EaseOut),
        label = "expandArrow"
    )

    Column(
        modifier = modifier
            .fillMaxWidth()
            .clip(shape)
            .background(colors.paper.copy(alpha = 0.62f))
            .border(0.6.dp, colors.paperDeep.copy(alpha = 0.50f), shape)
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .height(38.dp)
                .clickable(role = Role.Button, onClick = onToggle)
                .padding(horizontal = 11.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Text(
                text = title,
                style = sujiTightTextStyle(fontFamily, 12.sp, 16.sp, colors.inkSoft, FontWeight.Medium),
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f)
            )
            if (badge.isNotBlank()) {
                Box(
                    modifier = Modifier
                        .clip(RoundedCornerShape(6.dp))
                        .background(if (badgeActive) colors.accentMist else colors.paperWarm)
                        .padding(horizontal = 6.dp, vertical = 2.dp)
                ) {
                    Text(
                        text = badge,
                        style = sujiTightTextStyle(
                            fontFamily,
                            10.sp,
                            12.sp,
                            if (badgeActive) colors.accent else colors.inkGhost,
                            if (badgeActive) FontWeight.Medium else FontWeight.Normal
                        ),
                        maxLines = 1,
                        softWrap = false
                    )
                }
            }
            Icon(
                imageVector = Icons.Rounded.KeyboardArrowDown,
                contentDescription = null,
                tint = colors.inkGhost,
                modifier = Modifier.size(16.dp).rotate(arrowRot)
            )
        }
        AnimatedVisibility(
            visible = expanded,
            enter = expandVertically(tween(220, easing = SujiTokens.EaseSilky), expandFrom = Alignment.Top) +
                fadeIn(tween(170, easing = SujiTokens.EaseOut)),
            exit = shrinkVertically(tween(200, easing = SujiTokens.EaseSilky), shrinkTowards = Alignment.Top) +
                fadeOut(tween(120, easing = SujiTokens.EaseOut))
        ) {
            Column(
                modifier = Modifier.fillMaxWidth().padding(start = 11.dp, end = 11.dp, bottom = 11.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                HorizontalDivider(color = colors.paperDeep.copy(alpha = 0.40f), thickness = 0.6.dp)
                content()
            }
        }
    }
}
