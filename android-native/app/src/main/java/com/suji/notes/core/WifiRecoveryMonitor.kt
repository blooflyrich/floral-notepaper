package com.suji.notes.core

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest

/**
 * 轻量前台 WiFi 恢复监听器：
 * - 仅在 Activity 前台（`onStart` ~ `onStop`）注册，退后台立即注销，零耗电；
 * - 启动时记录当前已连 WiFi 句柄，跳过注册瞬间系统补发的首次 `onAvailable`；
 * - 仅在断网重连或切换新 WiFi 时触发回调，供同步引擎执行带冷却静默补同步。
 */
class WifiRecoveryMonitor(
    context: Context,
    private val onWifiRecovered: () -> Unit
) {
    private val cm = context.applicationContext.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
    private var registered = false

    @Volatile
    private var activeWifiHandle: Long? = null

    private val callback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) {
            val handle = network.networkHandle
            val prev = activeWifiHandle
            activeWifiHandle = handle
            if (prev != handle) {
                onWifiRecovered()
            }
        }

        override fun onLost(network: Network) {
            if (activeWifiHandle == network.networkHandle) {
                activeWifiHandle = null
            }
        }
    }

    fun start() {
        val manager = cm ?: return
        if (registered) return
        activeWifiHandle = currentWifiNetworkHandle(manager)
        val request = NetworkRequest.Builder()
            .addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
            .build()
        runCatching {
            manager.registerNetworkCallback(request, callback)
            registered = true
        }
    }

    fun stop() {
        val manager = cm ?: return
        if (!registered) return
        runCatching { manager.unregisterNetworkCallback(callback) }
        registered = false
    }

    private fun currentWifiNetworkHandle(manager: ConnectivityManager): Long? = runCatching {
        val active = manager.activeNetwork ?: return null
        val caps = manager.getNetworkCapabilities(active) ?: return null
        if (caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) active.networkHandle else null
    }.getOrNull()
}
