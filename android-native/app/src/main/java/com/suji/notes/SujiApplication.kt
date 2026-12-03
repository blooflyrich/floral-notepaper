package com.suji.notes

import android.app.Application
import com.suji.notes.core.SujiRepository
import com.suji.notes.ui.theme.SujiFontManager
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import ru.noties.jlatexmath.JLatexMathAndroid

class SujiApplication : Application() {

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

    companion object {
        @Volatile
        lateinit var instance: SujiApplication
            private set
    }
}
