package com.suji.notes

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class FloatingBubbleLayoutMathTest {

  // 模拟 3x 密度手机：竖屏 1080x2400，横屏 2400x1080，悬浮球 54dp = 162px
  private val density = 3f
  private val sizePx = 162
  private val metrics = BubbleEdgeMetrics.fromDensity(density)

  @Test
  fun portraitDefaultLandsOnRightWithStandardMargin() {
    val placement = FloatingBubbleLayoutMath.resolvePlacement(
      screenW = 1080,
      screenH = 2400,
      sizePx = sizePx,
      savedPortraitX = null,
      savedPortraitY = null,
      savedLandscapeOnRight = null,
      savedLandscapeY = null,
      metrics = metrics,
    )
    assertFalse(placement.landscape)
    assertTrue(placement.onRight)
    assertEquals(1080 - sizePx - 24, placement.activeX)
    assertEquals(placement.activeX, placement.idleX)
    assertEquals(FloatingBubbleLayoutMath.PORTRAIT_IDLE_ALPHA, placement.idleAlpha, 0.001f)
  }

  @Test
  fun rotatingFromPortraitToLandscapeDefaultsToRightHandSideEvenWhenPortraitXWasSmallerThanHalfLandscapeWidth() {
    // 复现旧版根因：竖屏右侧 x = 894 < 横屏半宽 1200，旧代码会错误吸附到左手边；
    // 即使竖屏曾手动拖到左侧（x = 24），横屏视频模式首次仍默认停靠右手边且更贴边。
    val fromPortraitRight = FloatingBubbleLayoutMath.resolvePlacement(
      screenW = 2400,
      screenH = 1080,
      sizePx = sizePx,
      savedPortraitX = 894,
      savedPortraitY = 1008,
      savedLandscapeOnRight = null,
      savedLandscapeY = null,
      metrics = metrics,
    )
    assertTrue(fromPortraitRight.landscape)
    assertTrue(fromPortraitRight.onRight)
    // 激活态紧贴右边（-3dp 抵消内部投影留白）：2400 - 162 + 9 = 2247
    assertEquals(2400 - sizePx + 9, fromPortraitRight.activeX)
    // 静置态进一步顺滑贴边收进（+18dp = +54px）：2400 - 162 + 54 = 2292
    assertEquals(2400 - sizePx + 54, fromPortraitRight.idleX)
    assertTrue(fromPortraitRight.idleX > fromPortraitRight.activeX)
    // Y 落在中部偏上（44%），避开底部视频进度条与顶部标题栏
    assertEquals(475, fromPortraitRight.y)
    assertEquals(FloatingBubbleLayoutMath.LANDSCAPE_IDLE_ALPHA, fromPortraitRight.idleAlpha, 0.001f)

    // 即使竖屏记忆在左手边，首次横屏仍默认在右手边
    val fromPortraitLeft = FloatingBubbleLayoutMath.resolvePlacement(
      screenW = 2400,
      screenH = 1080,
      sizePx = sizePx,
      savedPortraitX = 24,
      savedPortraitY = 600,
      savedLandscapeOnRight = null,
      savedLandscapeY = null,
      metrics = metrics,
    )
    assertTrue(fromPortraitLeft.onRight)
  }

  @Test
  fun landscapeCustomDragAndReturnToPortraitStayIndependent() {
    // 用户在横屏主动拖到左手边
    val snappedLeft = FloatingBubbleLayoutMath.resolveSnapAfterDrag(
      currentX = 200,
      currentY = 380,
      screenW = 2400,
      screenH = 1080,
      sizePx = sizePx,
      metrics = metrics,
    )
    assertTrue(snappedLeft.landscape)
    assertFalse(snappedLeft.onRight)
    assertEquals(-9, snappedLeft.activeX)
    assertEquals(-54, snappedLeft.idleX)
    assertEquals(380, snappedLeft.y)

    // 切回竖屏时，仍恢复用户之前的竖屏右侧位置（不被横屏拖拽污染）
    val backToPortrait = FloatingBubbleLayoutMath.resolvePlacement(
      screenW = 1080,
      screenH = 2400,
      sizePx = sizePx,
      savedPortraitX = 894,
      savedPortraitY = 1008,
      savedLandscapeOnRight = snappedLeft.onRight,
      savedLandscapeY = snappedLeft.y,
      metrics = metrics,
    )
    assertFalse(backToPortrait.landscape)
    assertTrue(backToPortrait.onRight)
    assertEquals(1080 - sizePx - 24, backToPortrait.activeX)
    assertEquals(1008, backToPortrait.y)
  }

  @Test
  fun landscapeQuickMenuStaysInsideCompactScreenHeightAndBesideRightBubble() {
    val (menuX, menuY) = FloatingBubbleLayoutMath.quickMenuOrigin(
      bubbleActiveX = 2400 - sizePx + 9,
      bubbleY = 900,
      bubbleSizePx = sizePx,
      onRight = true,
      menuWidthPx = 438,
      menuHeightEstPx = 624,
      screenW = 2400,
      screenH = 1080,
      landscape = true,
      gapPx = 30,
      sideMarginPx = 36,
      portraitVerticalMarginPx = 132,
      landscapeVerticalMarginPx = 48,
    )
    assertTrue(menuX + 438 < 2400 - sizePx)
    assertTrue(menuY >= 48)
    assertTrue(menuY + 624 <= 1080 - 48)
  }
}
