package com.suji.notes.core

import android.content.Context
import android.content.res.Configuration
import android.content.res.Resources
import androidx.annotation.StringRes
import androidx.appcompat.app.AppCompatDelegate
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.platform.LocalContext
import androidx.core.os.LocaleListCompat
import java.util.Locale

/**
 * 素记原生三语资源管理器（zh-CN / zh-HK / en-US）：
 * - 对接 `scripts/sync-android-locales.py` 自动生成的 `values* / strings_i18n.xml`；
 * - Compose 端通过 `ProvideSujiLocale` + `sujiString(R.string.*)` 实现 120fps 瞬时切语言且不重建 Activity；
 * - 同步调用 `AppCompatDelegate.setApplicationLocales`，确保原生系统弹窗、快捷方式与后台服务语言一致。
 */
object SujiLocaleManager {

    const val ZH_CN = "zh-CN"
    const val ZH_HK = "zh-HK"
    const val EN_US = "en-US"

    fun normalizeTag(raw: String?): String = when (raw?.trim()) {
        ZH_HK, "zh_HK", "zh-TW" -> ZH_HK
        EN_US, "en", "en_US" -> EN_US
        else -> ZH_CN
    }

    fun toJavaLocale(tag: String): Locale = when (normalizeTag(tag)) {
        ZH_HK -> Locale.forLanguageTag("zh-HK")
        EN_US -> Locale.ENGLISH
        else -> Locale.SIMPLIFIED_CHINESE
    }

    fun applyAppLocales(tag: String) {
        val normalized = normalizeTag(tag)
        val bcp47 = when (normalized) {
            ZH_HK -> "zh-HK"
            EN_US -> "en"
            else -> "zh-CN"
        }
        val desired = LocaleListCompat.forLanguageTags(bcp47)
        if (AppCompatDelegate.getApplicationLocales() != desired) {
            AppCompatDelegate.setApplicationLocales(desired)
        }
    }

    fun createLocalizedResources(baseContext: Context, tag: String): Resources {
        val locale = toJavaLocale(tag)
        val cfg = Configuration(baseContext.resources.configuration)
        cfg.setLocale(locale)
        return baseContext.createConfigurationContext(cfg).resources
    }
}

val LocalSujiResources = staticCompositionLocalOf<Resources?> { null }

@Composable
fun ProvideSujiLocale(
    localeTag: String,
    content: @Composable () -> Unit
) {
    val baseContext = LocalContext.current
    val normalized = remember(localeTag) { SujiLocaleManager.normalizeTag(localeTag) }
    val localizedResources = remember(baseContext, normalized) {
        SujiLocaleManager.createLocalizedResources(baseContext, normalized)
    }

    LaunchedEffect(normalized) {
        SujiLocaleManager.applyAppLocales(normalized)
    }

    CompositionLocalProvider(
        LocalSujiResources provides localizedResources,
        content = content
    )
}

@Composable
@ReadOnlyComposable
fun sujiString(@StringRes id: Int): String {
    val res = LocalSujiResources.current ?: LocalContext.current.resources
    return res.getString(id)
}

@Composable
@ReadOnlyComposable
fun sujiString(@StringRes id: Int, vararg formatArgs: Any): String {
    val res = LocalSujiResources.current ?: LocalContext.current.resources
    return res.getString(id, *formatArgs)
}
