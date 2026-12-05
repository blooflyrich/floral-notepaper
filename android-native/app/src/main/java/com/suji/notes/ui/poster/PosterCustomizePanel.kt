package com.suji.notes.ui.poster

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.suji.notes.R
import com.suji.notes.core.sujiString
import com.suji.notes.ui.design.SujiCompactSwitch
import com.suji.notes.ui.design.SujiSingleLineInput
import com.suji.notes.ui.home.sujiTightTextStyle
import com.suji.notes.ui.theme.LocalSujiColors
import com.suji.notes.ui.theme.LocalSujiFontFamily

/**
 * 宣纸长图可折叠自定义样式面板（底部落款、朱砂/主题印章、斜向防盗水印与元信息开关）。
 */
@Composable
internal fun PosterCustomizePanel(
    options: PosterOptions,
    onChange: (PosterOptions) -> Unit,
    onReset: () -> Unit
) {
    val colors = LocalSujiColors.current
    val fontFamily = LocalSujiFontFamily.current
    val cinnabar = Color(0xFFB93B32)

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(max = 260.dp)
            .background(colors.paperWarm.copy(alpha = 0.36f))
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 14.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(9.dp)
    ) {
        Text(sujiString(R.string.tr_poster_footer_label), style = sujiTightTextStyle(fontFamily, 10.5.sp, 13.sp, colors.inkFaint))
        SujiSingleLineInput(
            value = options.footerText,
            onValueChange = { onChange(options.copy(footerText = it.take(48))) },
            placeholder = sujiString(R.string.tr_poster_footer_placeholder),
            modifier = Modifier.fillMaxWidth()
        )
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(sujiString(R.string.tr_poster_seal_label), style = sujiTightTextStyle(fontFamily, 10.5.sp, 13.sp, colors.inkFaint))
                SujiSingleLineInput(
                    value = options.sealText,
                    onValueChange = { onChange(options.copy(sealText = it.take(4))) },
                    placeholder = sujiString(R.string.tr_poster_default_seal),
                    modifier = Modifier.fillMaxWidth()
                )
            }
            Row(Modifier.padding(top = 16.dp).height(34.dp).clip(RoundedCornerShape(10.dp)).border(0.75.dp, colors.paperDeep, RoundedCornerShape(10.dp))) {
                SealStyleButton(sujiString(R.string.tr_poster_seal_cinnabar), options.sealStyle == PosterSealStyle.CINNABAR, cinnabar) {
                    onChange(options.copy(sealStyle = PosterSealStyle.CINNABAR))
                }
                SealStyleButton(sujiString(R.string.tr_poster_seal_theme), options.sealStyle == PosterSealStyle.THEME, colors.accent) {
                    onChange(options.copy(sealStyle = PosterSealStyle.THEME))
                }
            }
        }
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
            Text(sujiString(R.string.tr_poster_watermark_toggle), style = sujiTightTextStyle(fontFamily, 12.sp, 15.sp, colors.inkSoft, FontWeight.Medium))
            SujiCompactSwitch(checked = options.watermarkEnabled, onCheckedChange = { onChange(options.copy(watermarkEnabled = it)) })
        }
        if (options.watermarkEnabled) {
            SujiSingleLineInput(
                value = options.watermarkText,
                onValueChange = { onChange(options.copy(watermarkText = it.take(36))) },
                placeholder = sujiString(R.string.tr_poster_watermark_placeholder),
                modifier = Modifier.fillMaxWidth()
            )
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                val densities = listOf(
                    PosterWatermarkDensity.LIGHT to sujiString(R.string.tr_poster_density_light),
                    PosterWatermarkDensity.MEDIUM to sujiString(R.string.tr_poster_density_medium),
                    PosterWatermarkDensity.STRONG to sujiString(R.string.tr_poster_density_strong)
                )
                for ((d, label) in densities) {
                    PosterToggleChip(label, options.watermarkDensity == d) { onChange(options.copy(watermarkDensity = d)) }
                }
            }
        }
        Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
            PosterToggleChip(sujiString(R.string.tr_poster_opt_texture), options.showPaperTexture) { onChange(options.copy(showPaperTexture = !options.showPaperTexture)) }
            PosterToggleChip(sujiString(R.string.tr_poster_opt_date), options.showDate) { onChange(options.copy(showDate = !options.showDate)) }
            PosterToggleChip(sujiString(R.string.tr_poster_opt_word_count), options.showWordCount) { onChange(options.copy(showWordCount = !options.showWordCount)) }
            PosterToggleChip(sujiString(R.string.tr_poster_opt_tags), options.showTags) { onChange(options.copy(showTags = !options.showTags)) }
            Text(
                text = sujiString(R.string.tr_poster_reset_options),
                style = sujiTightTextStyle(fontFamily, 11.sp, 14.sp, colors.inkGhost),
                modifier = Modifier.clip(RoundedCornerShape(8.dp)).clickable(onClick = onReset).padding(horizontal = 8.dp, vertical = 5.dp)
            )
        }
    }
    Box(Modifier.fillMaxWidth().height(0.65.dp).background(colors.paperDeep.copy(alpha = 0.48f)))
}

@Composable
private fun SealStyleButton(label: String, selected: Boolean, activeBg: Color, onClick: () -> Unit) {
    val colors = LocalSujiColors.current
    val fontFamily = LocalSujiFontFamily.current
    Box(
        modifier = Modifier.fillMaxHeight().background(if (selected) activeBg else colors.paper).clickable(onClick = onClick).padding(horizontal = 10.dp),
        contentAlignment = Alignment.Center
    ) {
        Text(
            text = label,
            style = sujiTightTextStyle(fontFamily, 11.sp, 14.sp, if (selected) Color.White else colors.inkFaint, if (selected) FontWeight.SemiBold else FontWeight.Normal),
            maxLines = 1,
            softWrap = false
        )
    }
}

@Composable
private fun PosterToggleChip(label: String, active: Boolean, onClick: () -> Unit) {
    val colors = LocalSujiColors.current
    val fontFamily = LocalSujiFontFamily.current
    Box(
        modifier = Modifier
            .height(26.dp)
            .clip(RoundedCornerShape(50))
            .background(if (active) colors.accentMist else colors.paper)
            .border(0.75.dp, if (active) colors.accent.copy(alpha = 0.55f) else colors.paperDeep, RoundedCornerShape(50))
            .clickable(onClick = onClick)
            .padding(horizontal = 10.dp),
        contentAlignment = Alignment.Center
    ) {
        Text(
            text = label,
            style = sujiTightTextStyle(fontFamily, 11.sp, 13.sp, if (active) colors.accent else colors.inkFaint, if (active) FontWeight.Medium else FontWeight.Normal),
            maxLines = 1,
            softWrap = false
        )
    }
}
