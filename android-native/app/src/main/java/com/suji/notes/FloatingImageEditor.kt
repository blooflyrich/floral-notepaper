package com.suji.notes

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PointF
import android.graphics.RectF
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.TextView
import java.io.File
import java.io.FileOutputStream
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin

/**
 * v1.5.2：悬浮窗内原地全屏图片编辑器（零 App 切换，直接在当前应用上层裁剪/涂鸦/荧光笔/箭头/矩形/马赛克）。
 * 所有坐标均以归一化原图比例 [0..1] 存储，导出时以原图全分辨率渲染，清晰无损。
 */
object FloatingImageEditorOverlay {
  private const val TOOL_CROP = 0
  private const val TOOL_BRUSH = 1
  private const val TOOL_HIGHLIGHTER = 2
  private const val TOOL_ARROW = 3
  private const val TOOL_RECT = 4
  private const val TOOL_MOSAIC = 5

  private data class StrokeAction(
    val tool: Int,
    val color: Int,
    val points: MutableList<PointF> = mutableListOf(),
    var x1: Float = 0f,
    var y1: Float = 0f,
    var x2: Float = 0f,
    var y2: Float = 0f,
  )

  private class AnnotateCanvasView(
    context: Context,
    private val sourceBitmap: Bitmap,
  ) : View(context) {
    private val dp = context.resources.displayMetrics.density
    var currentTool: Int = TOOL_CROP
    var currentColor: Int = Color.parseColor("#D93829")
    val actions = mutableListOf<StrokeAction>()
    private var activeAction: StrokeAction? = null

    // 归一化裁剪框 [0..1]
    var cropRect: RectF? = null
    private var dragCropStart: PointF? = null

    private val imgDest = RectF()
    private val bitmapPaint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
    private val drawPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      style = Paint.Style.STROKE
      strokeCap = Paint.Cap.ROUND
      strokeJoin = Paint.Join.ROUND
    }
    private val dimPaint = Paint().apply { color = Color.parseColor("#88000000") }
    private val cropBorderPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      color = Color.WHITE
      style = Paint.Style.STROKE
      strokeWidth = 2f * dp
    }
    private val mosaicPaint = Paint().apply { style = Paint.Style.FILL }

    private fun updateImageRect() {
      val vw = width.toFloat().coerceAtLeast(1f)
      val vh = height.toFloat().coerceAtLeast(1f)
      val pad = 12f * dp
      val availW = (vw - pad * 2).coerceAtLeast(1f)
      val availH = (vh - pad * 2).coerceAtLeast(1f)
      val scale = min(availW / sourceBitmap.width.toFloat(), availH / sourceBitmap.height.toFloat())
      val dw = sourceBitmap.width * scale
      val dh = sourceBitmap.height * scale
      val left = (vw - dw) / 2f
      val top = (vh - dh) / 2f
      imgDest.set(left, top, left + dw, top + dh)
    }

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
      super.onSizeChanged(w, h, oldw, oldh)
      updateImageRect()
    }

    private fun toNormX(x: Float): Float =
      ((x - imgDest.left) / imgDest.width().coerceAtLeast(1f)).coerceIn(0f, 1f)

    private fun toNormY(y: Float): Float =
      ((y - imgDest.top) / imgDest.height().coerceAtLeast(1f)).coerceIn(0f, 1f)

    override fun onTouchEvent(event: MotionEvent): Boolean {
      if (imgDest.width() <= 1f) updateImageRect()
      val nx = toNormX(event.x)
      val ny = toNormY(event.y)

      when (event.actionMasked) {
        MotionEvent.ACTION_DOWN -> {
          if (currentTool == TOOL_CROP) {
            dragCropStart = PointF(nx, ny)
            cropRect = RectF(nx, ny, nx, ny)
          } else {
            val action = StrokeAction(currentTool, currentColor, x1 = nx, y1 = ny, x2 = nx, y2 = ny)
            if (currentTool == TOOL_BRUSH || currentTool == TOOL_HIGHLIGHTER) {
              action.points.add(PointF(nx, ny))
            }
            activeAction = action
          }
          invalidate()
          return true
        }
        MotionEvent.ACTION_MOVE -> {
          if (currentTool == TOOL_CROP) {
            val s = dragCropStart ?: return true
            cropRect = RectF(min(s.x, nx), min(s.y, ny), max(s.x, nx), max(s.y, ny))
          } else {
            val a = activeAction ?: return true
            if (a.tool == TOOL_BRUSH || a.tool == TOOL_HIGHLIGHTER) {
              a.points.add(PointF(nx, ny))
            } else {
              a.x2 = nx
              a.y2 = ny
            }
          }
          invalidate()
          return true
        }
        MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
          if (currentTool == TOOL_CROP) {
            val r = cropRect
            if (r != null && (r.width() < 0.04f || r.height() < 0.04f)) {
              cropRect = null
            }
            dragCropStart = null
          } else {
            activeAction?.let { a ->
              actions.add(a)
              activeAction = null
            }
          }
          invalidate()
          return true
        }
      }
      return super.onTouchEvent(event)
    }

    private fun drawActionOn(canvas: Canvas, action: StrokeAction, dest: RectF, baseBitmap: Bitmap) {
      val w = dest.width()
      val h = dest.height()
      val unit = min(w, h)
      when (action.tool) {
        TOOL_BRUSH -> {
          if (action.points.size < 2) return
          drawPaint.color = action.color
          drawPaint.alpha = 255
          drawPaint.strokeWidth = (unit * 0.009f).coerceAtLeast(3f)
          val p = Path()
          p.moveTo(dest.left + action.points[0].x * w, dest.top + action.points[0].y * h)
          for (i in 1 until action.points.size) {
            p.lineTo(dest.left + action.points[i].x * w, dest.top + action.points[i].y * h)
          }
          canvas.drawPath(p, drawPaint)
        }
        TOOL_HIGHLIGHTER -> {
          if (action.points.size < 2) return
          drawPaint.color = action.color
          drawPaint.alpha = 105
          drawPaint.strokeWidth = (unit * 0.032f).coerceAtLeast(12f)
          val p = Path()
          p.moveTo(dest.left + action.points[0].x * w, dest.top + action.points[0].y * h)
          for (i in 1 until action.points.size) {
            p.lineTo(dest.left + action.points[i].x * w, dest.top + action.points[i].y * h)
          }
          canvas.drawPath(p, drawPaint)
        }
        TOOL_RECT -> {
          drawPaint.color = action.color
          drawPaint.alpha = 255
          drawPaint.strokeWidth = (unit * 0.0085f).coerceAtLeast(3f)
          val r = RectF(
            dest.left + min(action.x1, action.x2) * w,
            dest.top + min(action.y1, action.y2) * h,
            dest.left + max(action.x1, action.x2) * w,
            dest.top + max(action.y1, action.y2) * h,
          )
          canvas.drawRoundRect(r, 4f, 4f, drawPaint)
        }
        TOOL_ARROW -> {
          drawPaint.color = action.color
          drawPaint.alpha = 255
          val sw = (unit * 0.009f).coerceAtLeast(3.5f)
          drawPaint.strokeWidth = sw
          val sx = dest.left + action.x1 * w
          val sy = dest.top + action.y1 * h
          val ex = dest.left + action.x2 * w
          val ey = dest.top + action.y2 * h
          canvas.drawLine(sx, sy, ex, ey, drawPaint)
          val angle = atan2((ey - sy).toDouble(), (ex - sx).toDouble())
          val headLen = sw * 4.2f
          val wing = Math.toRadians(28.0)
          val xA = ex - (headLen * cos(angle - wing)).toFloat()
          val yA = ey - (headLen * sin(angle - wing)).toFloat()
          val xB = ex - (headLen * cos(angle + wing)).toFloat()
          val yB = ey - (headLen * sin(angle + wing)).toFloat()
          canvas.drawLine(ex, ey, xA, yA, drawPaint)
          canvas.drawLine(ex, ey, xB, yB, drawPaint)
        }
        TOOL_MOSAIC -> {
          val nLeft = min(action.x1, action.x2)
          val nTop = min(action.y1, action.y2)
          val nRight = max(action.x1, action.x2)
          val nBottom = max(action.y1, action.y2)
          val block = (unit * 0.028f).coerceAtLeast(8f)
          var y = dest.top + nTop * h
          val yEnd = dest.top + nBottom * h
          val xStart = dest.left + nLeft * w
          val xEnd = dest.left + nRight * w
          while (y < yEnd) {
            var x = xStart
            while (x < xEnd) {
              val bx = (((x - dest.left) / w) * baseBitmap.width).toInt().coerceIn(0, baseBitmap.width - 1)
              val by = (((y - dest.top) / h) * baseBitmap.height).toInt().coerceIn(0, baseBitmap.height - 1)
              mosaicPaint.color = baseBitmap.getPixel(bx, by)
              canvas.drawRect(x, y, min(x + block, xEnd), min(y + block, yEnd), mosaicPaint)
              x += block
            }
            y += block
          }
        }
      }
    }

    override fun onDraw(canvas: Canvas) {
      super.onDraw(canvas)
      if (imgDest.width() <= 1f) updateImageRect()
      canvas.drawBitmap(sourceBitmap, null, imgDest, bitmapPaint)
      for (a in actions) drawActionOn(canvas, a, imgDest, sourceBitmap)
      activeAction?.let { drawActionOn(canvas, it, imgDest, sourceBitmap) }

      cropRect?.let { r ->
        val cLeft = imgDest.left + r.left * imgDest.width()
        val cTop = imgDest.top + r.top * imgDest.height()
        val cRight = imgDest.left + r.right * imgDest.width()
        val cBottom = imgDest.top + r.bottom * imgDest.height()
        canvas.drawRect(imgDest.left, imgDest.top, imgDest.right, cTop, dimPaint)
        canvas.drawRect(imgDest.left, cBottom, imgDest.right, imgDest.bottom, dimPaint)
        canvas.drawRect(imgDest.left, cTop, cLeft, cBottom, dimPaint)
        canvas.drawRect(cRight, cTop, imgDest.right, cBottom, dimPaint)
        canvas.drawRect(cLeft, cTop, cRight, cBottom, cropBorderPaint)
      }
    }

    fun undo(): Boolean {
      if (actions.isNotEmpty()) {
        actions.removeAt(actions.lastIndex)
        invalidate()
        return true
      }
      if (cropRect != null) {
        cropRect = null
        invalidate()
        return true
      }
      return false
    }

    fun renderOutputBitmap(): Bitmap {
      val full = sourceBitmap.copy(Bitmap.Config.ARGB_8888, true)
      val canvas = Canvas(full)
      val fullDest = RectF(0f, 0f, full.width.toFloat(), full.height.toFloat())
      for (a in actions) {
        drawActionOn(canvas, a, fullDest, sourceBitmap)
      }
      val cr = cropRect ?: return full
      val left = (cr.left * full.width).toInt().coerceIn(0, full.width - 2)
      val top = (cr.top * full.height).toInt().coerceIn(0, full.height - 2)
      val right = (cr.right * full.width).toInt().coerceIn(left + 2, full.width)
      val bottom = (cr.bottom * full.height).toInt().coerceIn(top + 2, full.height)
      val cropped = Bitmap.createBitmap(full, left, top, right - left, bottom - top)
      if (cropped !== full) full.recycle()
      return cropped
    }
  }

  private fun dp(context: Context, v: Float): Int =
    TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, context.resources.displayMetrics).toInt()

  private fun statusBarTopPx(context: Context): Int {
    val resId = context.resources.getIdentifier("status_bar_height", "dimen", "android")
    val h = if (resId > 0) context.resources.getDimensionPixelSize(resId) else dp(context, 34f)
    return h.coerceAtLeast(dp(context, 28f))
  }

  fun create(
    context: Context,
    imagePath: String,
    onCancel: () -> Unit,
    onSaved: (String) -> Unit,
  ): View? {
    val bitmap = try {
      BitmapFactory.decodeFile(imagePath)
    } catch (_: Throwable) {
      null
    } ?: return null

    val root = LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      setBackgroundColor(Color.parseColor("#EB141715"))
      setPadding(dp(context, 10f), statusBarTopPx(context) + dp(context, 8f), dp(context, 10f), dp(context, 18f))
    }

    val canvasView = AnnotateCanvasView(context, bitmap)

    // 顶部操作条（取消 / 撤销 / 清裁剪 / 完成）
    val topBar = LinearLayout(context).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      setPadding(dp(context, 10f), dp(context, 7f), dp(context, 10f), dp(context, 7f))
      background = GradientDrawable().apply {
        setColor(Color.parseColor("#F5FAF7F0"))
        cornerRadius = dp(context, 14f).toFloat()
      }
    }

    fun makeTopBtn(label: String, primary: Boolean = false, onClick: () -> Unit): TextView = TextView(context).apply {
      text = label
      setTextColor(if (primary) Color.WHITE else Color.parseColor("#3D3D38"))
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
      typeface = if (primary) Typeface.DEFAULT_BOLD else Typeface.DEFAULT
      setPadding(dp(context, 11f), dp(context, 6f), dp(context, 11f), dp(context, 6f))
      background = GradientDrawable().apply {
        setColor(if (primary) Color.parseColor("#2D5A3D") else Color.parseColor("#ECE6D8"))
        cornerRadius = dp(context, 9f).toFloat()
      }
      setOnClickListener { onClick() }
    }

    topBar.addView(makeTopBtn("取消") {
      bitmap.recycle()
      onCancel()
    }, LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
      rightMargin = dp(context, 8f)
    })
    topBar.addView(makeTopBtn("↩ 撤销") { canvasView.undo() })
    topBar.addView(View(context), LinearLayout.LayoutParams(0, 1, 1f))
    topBar.addView(makeTopBtn("✓ 完成", primary = true) {
      val outBmp = canvasView.renderOutputBitmap()
      val outFile = File(context.cacheDir, "float_edit_${System.currentTimeMillis()}.png")
      val ok = try {
        FileOutputStream(outFile).use { fos ->
          outBmp.compress(Bitmap.CompressFormat.PNG, 95, fos)
          fos.flush()
        }
        true
      } catch (_: Throwable) {
        false
      } finally {
        outBmp.recycle()
        bitmap.recycle()
      }
      if (ok && outFile.exists()) onSaved(outFile.absolutePath) else onCancel()
    })

    root.addView(topBar, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))
    root.addView(canvasView, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f))

    // 底部工具 + 色板条
    val bottomDock = LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(dp(context, 10f), dp(context, 8f), dp(context, 10f), dp(context, 8f))
      background = GradientDrawable().apply {
        setColor(Color.parseColor("#F5FAF7F0"))
        cornerRadius = dp(context, 14f).toFloat()
      }
    }

    val toolBtns = mutableListOf<Pair<Int, TextView>>()
    fun refreshToolSelection() {
      for ((toolId, tv) in toolBtns) {
        val active = toolId == canvasView.currentTool
        tv.setTextColor(if (active) Color.WHITE else Color.parseColor("#3D3D38"))
        tv.background = GradientDrawable().apply {
          setColor(if (active) Color.parseColor("#2D5A3D") else Color.parseColor("#EFEAE0"))
          cornerRadius = dp(context, 9f).toFloat()
        }
      }
    }

    val toolRow = LinearLayout(context).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
    }
    val toolDefs = listOf(
      Pair(TOOL_CROP, "✂ 裁剪"),
      Pair(TOOL_BRUSH, "✏ 画笔"),
      Pair(TOOL_ARROW, "↗ 箭头"),
      Pair(TOOL_RECT, "⬜ 框选"),
      Pair(TOOL_HIGHLIGHTER, "🖍 荧光"),
      Pair(TOOL_MOSAIC, "▦ 马赛克"),
    )
    for ((id, label) in toolDefs) {
      val btn = TextView(context).apply {
        text = label
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
        typeface = Typeface.DEFAULT_BOLD
        setPadding(dp(context, 10f), dp(context, 6f), dp(context, 10f), dp(context, 6f))
        setOnClickListener {
          canvasView.currentTool = id
          refreshToolSelection()
        }
      }
      toolBtns.add(Pair(id, btn))
      toolRow.addView(
        btn,
        LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
          rightMargin = dp(context, 6f)
        },
      )
    }
    refreshToolSelection()
    val toolScroll = HorizontalScrollView(context).apply {
      isHorizontalScrollBarEnabled = false
      addView(toolRow)
    }
    bottomDock.addView(toolScroll, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))

    val colorRow = LinearLayout(context).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER
      setPadding(0, dp(context, 8f), 0, 0)
    }
    val colors = listOf(
      Color.parseColor("#D93829"),
      Color.parseColor("#E6A23C"),
      Color.parseColor("#2D7A4D"),
      Color.parseColor("#2563EB"),
      Color.parseColor("#1F2421"),
      Color.parseColor("#FFFFFF"),
    )
    val swatchViews = mutableListOf<Pair<Int, View>>()
    fun refreshSwatches() {
      for ((c, v) in swatchViews) {
        val active = c == canvasView.currentColor
        v.background = GradientDrawable().apply {
          shape = GradientDrawable.OVAL
          setColor(c)
          setStroke(
            dp(context, if (active) 2.5f else 1.2f).coerceAtLeast(1),
            if (active) Color.parseColor("#2D5A3D") else Color.parseColor("#B8B4AA"),
          )
        }
        v.scaleX = if (active) 1.18f else 1f
        v.scaleY = if (active) 1.18f else 1f
      }
    }
    val swatchSize = dp(context, 24f)
    for (c in colors) {
      val v = View(context).apply {
        setOnClickListener {
          canvasView.currentColor = c
          if (canvasView.currentTool == TOOL_CROP) {
            canvasView.currentTool = TOOL_BRUSH
            refreshToolSelection()
          }
          refreshSwatches()
        }
      }
      swatchViews.add(Pair(c, v))
      colorRow.addView(
        v,
        LinearLayout.LayoutParams(swatchSize, swatchSize).apply {
          leftMargin = dp(context, 7f)
          rightMargin = dp(context, 7f)
        },
      )
    }
    refreshSwatches()
    bottomDock.addView(colorRow, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))

    root.addView(bottomDock, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))
    return root
  }
}
