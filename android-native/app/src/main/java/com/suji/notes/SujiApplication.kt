package com.suji.notes

import android.app.Application
import android.content.Context
import coil3.ImageLoader
import coil3.SingletonImageLoader
import coil3.disk.DiskCache
import coil3.disk.directory
import coil3.memory.MemoryCache
import coil3.request.crossfade
import com.suji.notes.core.SujiRepository
import com.suji.notes.ui.theme.SujiFontManager
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import ru.noties.jlatexmath.JLatexMathAndroid

class SujiApplication : Application(), SingletonImageLoader.Factory {

    lateinit var repository: SujiRepository
        private set

    private val appScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    override fun onCreate() {
        super.onCreate()
        instance = this
        // 1:1 v3.2.2：最早阶段注册全局未捕获异常诊断处理器，写入 crash.log / native-diag.log
        NativeDiagLogger.installUncaughtExceptionHandler(applicationContext)
        repository = SujiRepository(this)
        // 鸿蒙字体与 JLaTeXMath 引擎全在后台 IO 线程异步预热，主线程首帧严格零阻塞！
        SujiFontManager.prewarmAsync(this)
        appScope.launch {
            runCatching { JLatexMathAndroid.init(applicationContext) }
        }
    }

    override fun newImageLoader(context: Context): ImageLoader {
        return ImageLoader.Builder(context)
            .memoryCache {
                MemoryCache.Builder()
                    .maxSizePercent(context, 0.22)
                    .build()
            }
            .diskCache {
                DiskCache.Builder()
                    .directory(context.cacheDir.resolve("coil3_image_cache"))
                    .maxSizeBytes(64L * 1024L * 1024L)
                    .build()
            }
            .crossfade(false) // 首帧直出配合 CoverMetaCache 锁高，彻底消灭瀑布流切回闪烁
            .build()
    }

    companion object {
        @Volatile
        lateinit var instance: SujiApplication
            private set
    }
}
