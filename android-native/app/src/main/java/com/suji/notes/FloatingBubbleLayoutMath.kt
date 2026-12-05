package com.suji.notes

import kotlin.math.roundToInt

/**
 * 悬浮球在不同屏幕方向下的边距、安全区与贴边参数（纯数值，便于 JVM 单测锁死契约）。
 *
 * 注意：`BubbleButtonView` 窗口宽高为 `54dp`，但内部可视磨砂圆盘半径为 `54dp * 0.415 ≈ 22.4dp`
 * （左右各自带 `~4.6dp` 透明投影留白）。
 * 因此：
 * - 竖屏沿用 `+8dp` 外边距，保持日常使用呼吸感；
 * - 横屏（看视频全屏场景）激活态取 `-3dp` 抵消内部投影留白，令可视圆盘紧贴物理边框（约 `1.6dp`）；
 *   静置 2.5s 后再顺滑贴边收进 `+18dp`（仍保留约 `31dp` 可视与触控区），最大程度不遮挡画面与字幕。
 */
data class BubbleEdgeMetrics(
  val portraitMarginPx: Int,
  val landscapeActiveInsetPx: Int,
  val landscapeIdleTuckPx: Int,
  val portraitMinYPx: Int,
  val portraitBottomInsetPx: Int,
  val portraitDragMinYPx: Int,
  val portraitDragBottomInsetPx: Int,
  val landscapeMinYPx: Int,
  val landscapeBottomInsetPx: Int,
) {
  companion object {
    fun fromDensity(density: Float): BubbleEdgeMetrics {
      fun dp(v: Float): Int = (v * density).roundToInt()
      return BubbleEdgeMetrics(
        portraitMarginPx = dp(8f),
        landscapeActiveInsetPx = -dp(3f),
        landscapeIdleTuckPx = dp(18f),
        portraitMinYPx = dp(48f),
        portraitBottomInsetPx = dp(72f),
        portraitDragMinYPx = dp(28f),
        portraitDragBottomInsetPx = dp(24f),
        landscapeMinYPx = dp(24f),
        landscapeBottomInsetPx = dp(28f),
      )
    }
  }
}

data class BubblePlacement(
  val landscape: Boolean,
  val onRight: Boolean,
  val activeX: Int,
  val idleX: Int,
  val y: Int,
  val idleAlpha: Float,
  val idleDelayMs: Long,
)

object FloatingBubbleLayoutMath {
  const val PORTRAIT_IDLE_ALPHA = 0.78f
  const val LANDSCAPE_IDLE_ALPHA = 0.56f
  const val PORTRAIT_IDLE_DELAY_MS = 3000L
  const val LANDSCAPE_IDLE_DELAY_MS = 2500L

  fun isLandscape(screenW: Int, screenH: Int): Boolean = screenW > screenH

  fun activeEdgeX(
    screenW: Int,
    sizePx: Int,
    onRight: Boolean,
    landscape: Boolean,
    metrics: BubbleEdgeMetrics,
  ): Int {
    return if (landscape) {
      if (onRight) {
        screenW - sizePx - metrics.landscapeActiveInsetPx
      } else {
        metrics.landscapeActiveInsetPx
      }
    } else {
      val m = metrics.portraitMarginPx
      if (onRight) {
        (screenW - sizePx - m).coerceAtLeast(m)
      } else {
        m
      }
    }
  }

  fun idleEdgeX(
    screenW: Int,
    sizePx: Int,
    onRight: Boolean,
    landscape: Boolean,
    metrics: BubbleEdgeMetrics,
  ): Int {
    if (!landscape) {
      return activeEdgeX(screenW, sizePx, onRight, landscape = false, metrics = metrics)
    }
    val tuck = metrics.landscapeIdleTuckPx.coerceAtMost((sizePx * 0.42f).roundToInt())
    return if (onRight) {
      screenW - sizePx + tuck
    } else {
      -tuck
    }
  }

  fun clampY(
    rawY: Int,
    screenH: Int,
    sizePx: Int,
    landscape: Boolean,
    dragging: Boolean,
    metrics: BubbleEdgeMetrics,
  ): Int {
    val minY = when {
      landscape -> metrics.landscapeMinYPx
      dragging -> metrics.portraitDragMinYPx
      else -> metrics.portraitMinYPx
    }
    val bottomInset = when {
      landscape -> metrics.landscapeBottomInsetPx
      dragging -> metrics.portraitDragBottomInsetPx
      else -> metrics.portraitBottomInsetPx
    }
    val maxY = (screenH - sizePx - bottomInset).coerceAtLeast(minY)
    return rawY.coerceIn(minY, maxY)
  }

  /**
   * 计算当前屏幕方向下的悬浮球目标布局：
   * - 横屏全屏模式：独立记忆横屏左右侧与 Y 坐标，默认固定落在**右手边中部（44% 高度）**，
   *   彻底避免旧版按竖屏像素 X 与横屏半宽比较导致每次横屏看视频都跳到左手边的问题；
   * - 竖屏模式：完整恢复竖屏记忆位置，互不污染。
   */
  fun resolvePlacement(
    screenW: Int,
    screenH: Int,
    sizePx: Int,
    savedPortraitX: Int?,
    savedPortraitY: Int?,
    savedLandscapeOnRight: Boolean?,
    savedLandscapeY: Int?,
    metrics: BubbleEdgeMetrics,
  ): BubblePlacement {
    val landscape = isLandscape(screenW, screenH)
    if (landscape) {
      val onRight = savedLandscapeOnRight ?: true
      val defaultY = (screenH * 0.44f).roundToInt()
      val y = clampY(
        rawY = savedLandscapeY ?: defaultY,
        screenH = screenH,
        sizePx = sizePx,
        landscape = true,
        dragging = false,
        metrics = metrics,
      )
      return BubblePlacement(
        landscape = true,
        onRight = onRight,
        activeX = activeEdgeX(screenW, sizePx, onRight, landscape = true, metrics = metrics),
        idleX = idleEdgeX(screenW, sizePx, onRight, landscape = true, metrics = metrics),
        y = y,
        idleAlpha = LANDSCAPE_IDLE_ALPHA,
        idleDelayMs = LANDSCAPE_IDLE_DELAY_MS,
      )
    }

    val defaultRightX = activeEdgeX(screenW, sizePx, onRight = true, landscape = false, metrics = metrics)
    val rawX = savedPortraitX ?: defaultRightX
    val onRight = rawX + sizePx / 2 >= screenW / 2
    val defaultY = (screenH * 0.42f).roundToInt()
    val y = clampY(
      rawY = savedPortraitY ?: defaultY,
      screenH = screenH,
      sizePx = sizePx,
      landscape = false,
      dragging = false,
      metrics = metrics,
    )
    val activeX = activeEdgeX(screenW, sizePx, onRight, landscape = false, metrics = metrics)
    return BubblePlacement(
      landscape = false,
      onRight = onRight,
      activeX = activeX,
      idleX = activeX,
      y = y,
      idleAlpha = PORTRAIT_IDLE_ALPHA,
      idleDelayMs = PORTRAIT_IDLE_DELAY_MS,
    )
  }

  /** 根据拖动松手时的中心点计算贴边目标（同时区分竖屏/横屏左右侧与贴边深度）。 */
  fun resolveSnapAfterDrag(
    currentX: Int,
    currentY: Int,
    screenW: Int,
    screenH: Int,
    sizePx: Int,
    metrics: BubbleEdgeMetrics,
  ): BubblePlacement {
    val landscape = isLandscape(screenW, screenH)
    val onRight = currentX + sizePx / 2 >= screenW / 2
    val y = clampY(
      rawY = currentY,
      screenH = screenH,
      sizePx = sizePx,
      landscape = landscape,
      dragging = true,
      metrics = metrics,
    )
    return BubblePlacement(
      landscape = landscape,
      onRight = onRight,
      activeX = activeEdgeX(screenW, sizePx, onRight, landscape = landscape, metrics = metrics),
      idleX = idleEdgeX(screenW, sizePx, onRight, landscape = landscape, metrics = metrics),
      y = y,
      idleAlpha = if (landscape) LANDSCAPE_IDLE_ALPHA else PORTRAIT_IDLE_ALPHA,
      idleDelayMs = if (landscape) LANDSCAPE_IDLE_DELAY_MS else PORTRAIT_IDLE_DELAY_MS,
    )
  }

  /** 计算一级快捷菜单坐标，确保横屏贴边时菜单完整落在屏内且紧贴激活态悬浮球。 */
  fun quickMenuOrigin(
    bubbleActiveX: Int,
    bubbleY: Int,
    bubbleSizePx: Int,
    onRight: Boolean,
    menuWidthPx: Int,
    menuHeightEstPx: Int,
    screenW: Int,
    screenH: Int,
    landscape: Boolean,
    gapPx: Int,
    sideMarginPx: Int,
    portraitVerticalMarginPx: Int,
    landscapeVerticalMarginPx: Int,
  ): Pair<Int, Int> {
    val clampedBubbleX = bubbleActiveX.coerceIn(0, (screenW - bubbleSizePx).coerceAtLeast(0))
    val targetX = if (onRight) {
      (clampedBubbleX - menuWidthPx - gapPx).coerceAtLeast(sideMarginPx)
    } else {
      (clampedBubbleX + bubbleSizePx + gapPx)
        .coerceAtMost((screenW - menuWidthPx - sideMarginPx).coerceAtLeast(sideMarginPx))
    }
    val vMargin = if (landscape) landscapeVerticalMarginPx else portraitVerticalMarginPx
    val maxY = (screenH - menuHeightEstPx - vMargin).coerceAtLeast(vMargin)
    val targetY = (bubbleY - vMargin).coerceIn(vMargin, maxY)
    return Pair(targetX, targetY)
  }
}
