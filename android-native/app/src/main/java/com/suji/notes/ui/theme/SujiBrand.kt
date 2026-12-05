package com.suji.notes.ui.theme

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Star
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.text.PlatformTextStyle
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.LineHeightStyle
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/**
 * 1:1 复刻 v3.2.2 `SujiLogo.tsx` 极简东方几何图标（固定尺寸，绝不因涟漪扩撑引起 10dp 跳动）。
 */
@Composable
fun SujiLogo(
    size: Dp = 24.dp,
    modifier: Modifier = Modifier
) {
    Canvas(modifier = modifier.size(size)) {
        val sx = this.size.width / 64f
        val sy = this.size.height / 64f
        fun px(v: Float) = v * sx
        fun py(v: Float) = v * sy

        val plateBrush = Brush.linearGradient(
            colors = listOf(Color(0xFFFBF9F4), Color(0xFFECE6D8)),
            start = Offset(px(6f), py(6f)),
            end = Offset(px(58f), py(58f))
        )
        drawRoundRect(
            brush = plateBrush,
            topLeft = Offset(px(2f), py(2f)),
            size = Size(px(60f), py(60f)),
            cornerRadius = CornerRadius(px(14.5f), py(14.5f))
        )
        drawRoundRect(
            color = Color(0xFF2D5A3D).copy(alpha = 0.14f),
            topLeft = Offset(px(2f), py(2f)),
            size = Size(px(60f), py(60f)),
            cornerRadius = CornerRadius(px(14.5f), py(14.5f)),
            style = Stroke(width = px(1.1f))
        )

        rotate(degrees = -6f, pivot = Offset(px(29f), py(34f))) {
            drawRoundRect(
                color = Color(0xFFE5DFD2),
                topLeft = Offset(px(14.5f), py(16.5f)),
                size = Size(px(30f), py(36f)),
                cornerRadius = CornerRadius(px(5.2f), py(5.2f))
            )
            drawRoundRect(
                color = Color(0xFF2D5A3D).copy(alpha = 0.12f),
                topLeft = Offset(px(14.5f), py(16.5f)),
                size = Size(px(30f), py(36f)),
                cornerRadius = CornerRadius(px(5.2f), py(5.2f)),
                style = Stroke(width = px(0.9f))
            )
        }

        val cardPath = Path().apply {
            moveTo(px(22.5f), py(12f))
            lineTo(px(39.2f), py(12f))
            lineTo(px(50f), py(22.8f))
            lineTo(px(50f), py(47.5f))
            quadraticTo(px(50f), py(52.5f), px(45f), py(52.5f))
            lineTo(px(22.5f), py(52.5f))
            quadraticTo(px(17.5f), py(52.5f), px(17.5f), py(47.5f))
            lineTo(px(17.5f), py(17f))
            quadraticTo(px(17.5f), py(12f), px(22.5f), py(12f))
            close()
        }
        drawPath(
            path = cardPath,
            brush = Brush.linearGradient(
                colors = listOf(Color(0xFFFFFFFF), Color(0xFFF6F2E9)),
                start = Offset(px(18f), py(12f)),
                end = Offset(px(48f), py(52f))
            )
        )
        drawPath(
            path = cardPath,
            color = Color(0xFF2D5A3D).copy(alpha = 0.14f),
            style = Stroke(width = px(1f))
        )

        drawRoundRect(
            color = Color(0xFF2D5A3D).copy(alpha = 0.82f),
            topLeft = Offset(px(23.2f), py(27.2f)),
            size = Size(px(11.2f), py(2.4f)),
            cornerRadius = CornerRadius(px(1.2f), py(1.2f))
        )
        drawRoundRect(
            color = Color(0xFF466853).copy(alpha = 0.34f),
            topLeft = Offset(px(23.2f), py(34.0f)),
            size = Size(px(19.6f), py(2.1f)),
            cornerRadius = CornerRadius(px(1.05f), py(1.05f))
        )
        drawRoundRect(
            color = Color(0xFF466853).copy(alpha = 0.24f),
            topLeft = Offset(px(23.2f), py(39.8f)),
            size = Size(px(15.0f), py(2.1f)),
            cornerRadius = CornerRadius(px(1.05f), py(1.05f))
        )

        val foldPath = Path().apply {
            moveTo(px(39.2f), py(12f))
            lineTo(px(50f), py(22.8f))
            lineTo(px(42.4f), py(22.8f))
            quadraticTo(px(39.2f), py(22.8f), px(39.2f), py(19.6f))
            close()
        }
        drawPath(
            path = foldPath,
            brush = Brush.linearGradient(
                colors = listOf(Color(0xFF4C9166), Color(0xFF265036)),
                start = Offset(px(39f), py(12f)),
                end = Offset(px(50f), py(23f))
            )
        )
        drawLine(
            color = Color(0xFFC5EBCE).copy(alpha = 0.55f),
            start = Offset(px(39.4f), py(12.2f)),
            end = Offset(px(49.8f), py(22.6f)),
            strokeWidth = px(0.9f)
        )
    }
}

fun normalizeTag(raw: String): String =
    raw.trim()
        .trimStart('#')
        .replace(Regex("/+"), "/")
        .trim('/')
        .trim()

@Immutable
data class TagPigment(
    val id: String,
    val name: String,
    val lightHex: String,
    val darkHex: String
) {
    fun color(isDark: Boolean): Color = MonetEngine.hexToColor(if (isDark) darkHex else lightHex)
}

object TagPigments {
    val ALL: List<TagPigment> = listOf(
        TagPigment("bamboo", "竹青", "#2d5a3d", "#72bf90"),
        TagPigment("indigo", "黛蓝", "#355c7d", "#82b2e0"),
        TagPigment("ochre", "赭石", "#9b5536", "#e09978"),
        TagPigment("rouge", "胭脂", "#a14354", "#e58797"),
        TagPigment("gamboge", "藤黄", "#946b1e", "#dcb863"),
        TagPigment("turquoise", "松石", "#226c6a", "#69c0bc"),
        TagPigment("sandalwood", "紫檀", "#6b4a7d", "#b895cb"),
        TagPigment("inkstone", "墨韵", "#4a5853", "#97aba3")
    )

    val STARTER_SUGGESTIONS: List<String> = listOf("复盘", "灵感", "待办", "摘录", "工作", "日常")

    fun forTag(tag: String): TagPigment {
        val root = normalizeTag(tag).substringBefore('/').lowercase()
        var hash: UInt = 2166136261u
        for (ch in root) {
            hash = hash xor ch.code.toUInt()
            hash *= 16777619u
        }
        return ALL[(hash % ALL.size.toUInt()).toInt()]
    }
}

@Composable
fun OrientalTagPill(
    tag: String,
    count: Int? = null,
    active: Boolean = false,
    compact: Boolean = false,
    pinned: Boolean = false,
    displayLabel: String? = null,
    onClick: (() -> Unit)? = null,
    onLongClick: (() -> Unit)? = null,
    modifier: Modifier = Modifier
) {
    val colors = LocalSujiColors.current
    val fontFamily = LocalSujiFontFamily.current
    val pigment = TagPigments.forTag(tag).color(colors.isDark)
    val bg = when {
        active -> pigment
        colors.isDark -> pigment.copy(alpha = 0.16f)
        else -> pigment.copy(alpha = 0.10f)
    }
    val borderColor = when {
        active -> pigment
        colors.isDark -> pigment.copy(alpha = 0.34f)
        else -> pigment.copy(alpha = 0.24f)
    }
    val activeInk = if (colors.isDark) colors.paper else Color.White
    val textColor = if (active) activeInk else pigment
    val dotColor = if (active) activeInk.copy(alpha = 0.88f) else pigment

    val slashIdx = tag.lastIndexOf('/')
    val parentPart = if (displayLabel == null && slashIdx > 0) tag.substring(0, slashIdx + 1) else ""
    val leafPart = displayLabel ?: if (slashIdx > 0) tag.substring(slashIdx + 1) else tag
    val pillShape = RoundedCornerShape(SujiTokens.PillRadius)
    val tightLineStyle = LineHeightStyle(
        alignment = LineHeightStyle.Alignment.Center,
        trim = LineHeightStyle.Trim.Both
    )
    val labelStyle = TextStyle(
        fontFamily = fontFamily,
        fontSize = if (compact) 8.5.sp else 11.sp,
        lineHeight = if (compact) 8.5.sp else 11.sp,
        fontWeight = if (active) FontWeight.Medium else FontWeight.Normal,
        platformStyle = PlatformTextStyle(includeFontPadding = false),
        lineHeightStyle = tightLineStyle
    )
    val countStyle = TextStyle(
        fontFamily = fontFamily,
        fontSize = 10.sp,
        lineHeight = 10.sp,
        fontFeatureSettings = "tnum",
        fontWeight = FontWeight.Normal,
        color = textColor.copy(alpha = 0.72f),
        platformStyle = PlatformTextStyle(includeFontPadding = false),
        lineHeightStyle = tightLineStyle
    )
    val labelText = buildAnnotatedString {
        if (parentPart.isNotEmpty()) {
            withStyle(SpanStyle(color = textColor.copy(alpha = 0.65f))) {
                append(parentPart)
            }
        }
        withStyle(SpanStyle(color = textColor)) {
            append(leafPart)
        }
    }

    Row(
        modifier = modifier
            .height(if (compact) 16.5.dp else 26.dp)
            .then(
                if (active) {
                    Modifier.shadow(
                        elevation = 3.dp,
                        shape = pillShape,
                        ambientColor = pigment.copy(alpha = 0.36f),
                        spotColor = pigment.copy(alpha = 0.42f)
                    )
                } else Modifier
            )
            .clip(pillShape)
            .background(bg)
            .border(if (compact) 0.6.dp else 0.75.dp, borderColor, pillShape)
            .then(
                when {
                    onClick != null && onLongClick != null ->
                        Modifier.combinedClickable(onClick = onClick, onLongClick = onLongClick)
                    onClick != null -> Modifier.clickable(onClick = onClick)
                    else -> Modifier
                }
            )
            .padding(horizontal = if (compact) 5.5.dp else 9.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(if (compact) 3.dp else 4.5.dp)
    ) {
        if (pinned && !compact) {
            Icon(
                imageVector = Icons.Rounded.Star,
                contentDescription = null,
                tint = dotColor,
                modifier = Modifier.size(10.dp)
            )
        } else {
            Box(
                modifier = Modifier
                    .size(if (compact) 3.5.dp else 4.5.dp)
                    .clip(CircleShape)
                    .background(dotColor)
            )
        }
        Text(
            text = labelText,
            style = labelStyle,
            maxLines = 1,
            softWrap = false,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.widthIn(max = if (compact) 76.dp else 128.dp)
        )
        if (count != null) {
            Text(
                text = "$count",
                style = countStyle,
                maxLines = 1,
                softWrap = false
            )
        }
    }
}

/**
 * 从 Markdown 与 HTML 笔记正文中按出现顺序提取所有图片引用，供多图灯箱左右切换使用。
 */
fun extractAllImageSrcs(content: String): List<String> {
    if (content.isBlank()) return emptyList()
    val re = Regex(
        """!\[[^\]]*]\((?:<([^>]+)>|([^)\s]+))(?:\s+"[^"]*")?\)|<img\b[^>]*>""",
        RegexOption.IGNORE_CASE
    )
    val attrRe = Regex("""([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))""")
    val out = mutableListOf<String>()
    for (m in re.findAll(content)) {
        val raw = m.value
        val src = if (raw.startsWith("![")) {
            m.groupValues[1].ifEmpty { m.groupValues[2] }.trim()
        } else {
            val attrs = mutableMapOf<String, String>()
            for (am in attrRe.findAll(raw)) {
                val k = am.groupValues[1].lowercase()
                val v = am.groupValues[2].ifEmpty { am.groupValues[3].ifEmpty { am.groupValues[4] } }
                attrs[k] = v
            }
            (attrs["data-floral-src"] ?: attrs["data-floral-image"] ?: attrs["src"])?.trim().orEmpty()
        }
        if (src.isNotBlank() && !out.contains(src)) {
            out.add(src)
        }
    }
    return out
}
