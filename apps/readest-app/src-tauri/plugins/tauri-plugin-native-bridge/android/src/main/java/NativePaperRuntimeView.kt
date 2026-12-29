package com.readest.native_bridge

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapShader
import android.graphics.BlendMode
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorSpace
import android.graphics.HardwareRenderer
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.Rect
import android.graphics.RenderNode
import android.graphics.RuntimeShader
import android.graphics.Shader
import android.hardware.HardwareBuffer
import android.media.ImageReader
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.os.Process
import android.util.Log
import android.view.View
import androidx.annotation.RequiresApi
import com.readest.native_bridge.CylindricalCurlMath.BandProjection.Part
import java.nio.ShortBuffer

/**
 * Curl and single-column Page Flip drawn by AGSL in the popup's own HWUI frames:
 * no GL thread, no SurfaceTexture queue and no cross-thread presentation. It draws
 * what [NativePaperView] draws, from the same mesh and flip model.
 */
@RequiresApi(33)
internal class NativePaperRuntimeView(context: Context) : View(context), PaperSurface {
    internal val displayWake = PaperDisplayWake(this)

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        post { if (!disposed && isAttachedToWindow) displayWake.attach() }
    }

    override fun onDetachedFromWindow() {
        displayWake.detach()
        super.onDetachedFromWindow()
    }

    override val host: View get() = this
    override var onFailure: ((Exception) -> Unit)? = null
    override val supportsFlip get() = true
    override val usesRuntimeShader get() = true
    /** Both shaders compiled; otherwise every turn draws with [NativePaperView]. */
    val isUsable get() = curlShader != null && flipShader != null

    /** A resident page, its shader at view size (as GL's normalized coordinates stretch it), and its paper colour. */
    private class Page(val bitmap: Bitmap, val paperColor: Int) {
        val shader = BitmapShader(bitmap, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP).apply {
            filterMode = BitmapShader.FILTER_MODE_LINEAR
        }
        private var fitW = bitmap.width
        private var fitH = bitmap.height
        private val scale = Matrix()
        fun fit(w: Int, h: Int) {
            if (fitW == w && fitH == h) return
            fitW = w; fitH = h
            scale.setScale(w.toFloat() / bitmap.width, h.toFloat() / bitmap.height)
            shader.setLocalMatrix(scale)
        }
    }

    private val main = Handler(Looper.getMainLooper())
    private var uploads: Handler? = null
    @Volatile private var disposed = false
    // Drawing a cached page must refresh its place in the eviction order.
    // After reversing, the oldest upload can be the page just left.
    private val pages = LinkedHashMap<String, Page>(8, 0.75f, true)
    private val maxPages = maxResidentPages(context)
    private val curlShader = compile(CURL_SHADER)
    private val flipShader = compile(FLIP_SHADER)
    // The opaque page and shader rectangles tile the frame at integer pixel boundaries.
    private val curlPaint = Paint(0).apply { blendMode = BlendMode.SRC }
    private val flipPaint = Paint(0).apply { blendMode = BlendMode.SRC }
    // RuntimeShader inputs cannot be null. The placeholder never reaches a
    // draw: the next scene always binds both live pages before using the paint.
    private val emptyPage = BitmapShader(Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888),
        Shader.TileMode.CLAMP, Shader.TileMode.CLAMP)
    private val flatPaint = Paint(0).apply { isDither = false; blendMode = BlendMode.SRC }
    private val scaledPaint = Paint(Paint.FILTER_BITMAP_FLAG).apply { blendMode = BlendMode.SRC }
    private val bounds = Rect()
    private val strip = Rect()
    private val curl = CylindricalCurlMath.Params()
    private val projection = CylindricalCurlMath.BandProjection()
    private val flipFrame = FloatArray(PageFlipModel.FRAME_SIZE)
    private var flipMode = false
    private var lutDirty = false
    private var lutHalves = ShortArray(0)
    private var lutBuffer: ShortBuffer? = null
    // Both pages and their fitted matrices stay fixed within a turn.
    // Only the pose (or the flip LUT) changes at display refresh rate.
    private var boundShader: RuntimeShader? = null
    private var lut: Bitmap? = null
    private var lutShader: BitmapShader? = null
    private var current: String? = null
    private var destination: String? = null
    private var forward = true
    private var rtl = false
    private var columns = 1
    private var progress = 0f
    private var grabY = 0.5f
    private var presentation = 0L

    init {
        isForceDarkAllowed = false
        if (isUsable) warmUp()
    }

    /** Promote the capture off the UI thread. A failed promotion leaves the CPU bitmap with the page. */
    override fun upload(key: String, bitmap: Bitmap, valid: () -> Boolean, release: (Bitmap) -> Unit,
                        idleReplace: String?,
                        done: (Boolean, List<String>, Exception?) -> Unit) {
        uploadWorker().post read@{
            // Like NativePaperView: refuse a stale capture unread, and fail the upload of
            // one too small to read instead of ending the app.
            val paperColor = try { if (valid()) bitmap.getPixel(2, 2) else null } catch (error: Exception) { error }
            if (paperColor !is Int) {
                release(bitmap)
                main.post { done(false, pages.keys.toList(), paperColor as Exception?) }
                return@read
            }
            bitmap.setHasAlpha(false)
            val stored = runCatching { bitmap.copy(Bitmap.Config.HARDWARE, false) }.getOrNull() ?: bitmap
            if (stored !== bitmap) release(bitmap)
            main.post commit@{
                if (disposed || !valid() || (idleReplace != null &&
                        !canAdmitIdlePage(pages.keys, maxPages, idleReplace, current, destination))) {
                    if (stored === bitmap) release(bitmap) else stored.recycle()
                    done(false, pages.keys.toList(), null)
                    return@commit
                }
                pages.remove(key)?.let { recycleLater(it) }
                // Replace only after validation, on the same UI turn as insertion.
                if (idleReplace != null && pages.size >= maxPages)
                    pages.remove(idleReplace)?.let { recycleLater(it) }
                pages[key] = Page(stored, paperColor)
                if (key == current || key == destination) boundShader = null
                while (pages.size > maxPages) {
                    val oldest = pages.keys.firstOrNull { it != current && it != destination } ?: break
                    recycleLater(pages.remove(oldest)!!)
                }
                done(true, pages.keys.toList(), null)
            }
        }
    }

    /** Let a frame already recorded with an evicted page finish before freeing it. */
    private fun recycleLater(page: Page) { main.postDelayed({ page.bitmap.recycle() }, 50) }

    override fun scene(from: String, to: String, forwards: Boolean, mirrored: Boolean,
                       p: Float, y: Float, spreadColumns: Int, done: (Exception?) -> Unit) {
        if (!pages.containsKey(from) || !pages.containsKey(to)) {
            done(IllegalStateException("Native page textures are not ready")); return
        }
        // A confirmed preview keeps its page inputs. Upload and size changes
        // invalidate bindings independently, even when the keys stay the same.
        if (current != from || destination != to || forward != forwards ||
            rtl != mirrored || columns != spreadColumns) boundShader = null
        current = from; destination = to; forward = forwards; rtl = mirrored
        columns = spreadColumns
        draw(p, y)
        done(null)
    }

    override fun setFlip(frame: FloatArray?) {
        flipMode = frame != null
        if (frame != null) { frame.copyInto(flipFrame); lutDirty = true }
    }

    override fun draw(p: Float, y: Float) {
        progress = p.coerceIn(0f, 1f); grabY = y
        invalidate()
    }

    /** Acknowledge once the frame holding this pose is committed. */
    override fun drawPresented(p: Float, y: Float, done: (Exception?) -> Unit) {
        val token = ++presentation
        draw(p, y)
        viewTreeObserver.registerFrameCommitCallback { if (presentation == token) done(null) }
    }

    override fun discardPresentation() { presentation++ }

    // Removing the page map alone leaves the last two full-size hardware
    // buffers pinned by the shader inputs and Paint's cached native shader.
    private fun releasePageInputs() {
        boundShader = null
        fun unbind(paint: Paint) {
            val shader = paint.shader as? RuntimeShader ?: return
            paint.shader = null
            shader.setInputShader("uFront", emptyPage)
            shader.setInputShader("uBack", emptyPage)
        }
        unbind(curlPaint)
        unbind(flipPaint)
    }

    override fun clear(preserveScene: Boolean) {
        pages.keys.filter { !preserveScene || (it != current && it != destination) }
            .forEach { recycleLater(pages.remove(it)!!) }
        if (!preserveScene) {
            current = null; destination = null
            releasePageInputs()
            invalidate()
        }
    }

    override fun drop(key: String, valid: () -> Boolean, done: () -> Unit) {
        if (valid()) pages.remove(key)?.let { recycleLater(it) }
        done()
    }

    override fun dispose() {
        displayWake.detach()
        disposed = true; presentation++
        uploads?.post { releaseWarmup() }
        uploads?.looper?.quitSafely(); uploads = null
        releasePageInputs()
        pages.values.forEach { recycleLater(it) }; pages.clear()
        current = null; destination = null
    }

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)
        boundShader = null
    }

    override fun onDraw(canvas: Canvas) {
        val w = width; val h = height
        if (w <= 0 || h <= 0) return
        val base = pages[(if (forward) destination else current) ?: return] ?: return
        val sheet = pages[(if (forward) current else destination) ?: return] ?: return
        base.fit(w, h); sheet.fit(w, h)
        if (flipMode) return drawFlip(canvas, base, sheet, w, h)
        val pose = if (forward) progress else 1f - progress
        bounds.set(0, 0, w, h)
        if (pose <= 0f || pose >= 0.9999f) {
            // The flat cover uses only its bitmap. An idle preview can evict
            // the other page before another curl binds a fresh pair of inputs.
            releasePageInputs()
            return drawFlat(canvas, if (pose <= 0f) sheet.bitmap else base.bitmap, 0, w, 0, h)
        }
        val wf = w.toFloat(); val hf = h.toFloat()
        CylindricalCurlMath.params(wf, pose, grabY, columns, curl)
        curlShader!!.apply {
            val bind = boundShader !== this
            if (bind) {
                setInputShader("uFront", sheet.shader)
                setInputShader("uBack", base.shader)
                curlPaint.shader = this
            }
            setCurlPose(wf, hf, curl, columns, rtl, bind)
            boundShader = this
        }
        val leftPage = if (rtl) base.bitmap else sheet.bitmap
        val rightPage = if (rtl) sheet.bitmap else base.bitmap
        projection.forEachTile(w, h, curl, columns >= 2, rtl) { part, left, top, right, bottom ->
            when (part) {
                Part.LEFT -> drawFlat(canvas, leftPage, left, right, top, bottom)
                Part.RIGHT -> drawFlat(canvas, rightPage, left, right, top, bottom)
                Part.CURL -> canvas.drawRect(left.toFloat(), top.toFloat(), right.toFloat(), bottom.toFloat(), curlPaint)
            }
        }
    }

    private fun drawFlat(canvas: Canvas, bitmap: Bitmap, left: Int, right: Int, top: Int, bottom: Int) {
        strip.set(left, top, right, bottom)
        if (bitmap.width == bounds.right && bitmap.height == bounds.bottom) {
            canvas.drawBitmap(bitmap, strip, strip, flatPaint)
        } else {
            // Keep Page.fit's full-page transform. Rounding a fractional source edge shifts text.
            val save = canvas.save()
            canvas.clipRect(strip)
            canvas.drawBitmap(bitmap, null, bounds, scaledPaint)
            canvas.restoreToCount(save)
        }
    }

    private fun drawFlip(canvas: Canvas, base: Page, sheet: Page, w: Int, h: Int) {
        if (lut?.width != w) {
            lut = Bitmap.createBitmap(w, 2, Bitmap.Config.RGBA_F16, false, ColorSpace.get(ColorSpace.Named.LINEAR_EXTENDED_SRGB))
            lutHalves = ShortArray(w * 2 * 4)
            lutBuffer = ShortBuffer.wrap(lutHalves)
            lutDirty = true
        }
        val table = lut!!
        if (lutDirty) {
            PageFlipLut.fill(flipFrame, lutHalves, w)
            val buffer = lutBuffer!!
            buffer.rewind()
            table.copyPixelsFromBuffer(buffer)
            // A shader made before the copy would keep sampling the old pixels.
            lutShader = BitmapShader(table, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP).apply {
                filterMode = BitmapShader.FILTER_MODE_NEAREST
            }
            lutDirty = false
        }
        flipShader!!.apply {
            if (boundShader !== this) {
                setInputShader("uFront", sheet.shader)
                setInputShader("uBack", base.shader)
                flipPaint.shader = this
                setFloatUniform("uSize", w.toFloat(), h.toFloat())
                setFloatUniform("uMirror", if (rtl) 1f else 0f)
                setColorUniform("uPaper", sheet.paperColor)
                boundShader = this
            }
            // Raw samples: the table holds numbers, not colours.
            setInputBuffer("uLut", lutShader!!)
        }
        canvas.drawRect(0f, 0f, w.toFloat(), h.toFloat(), flipPaint)
    }

    // The first GPU submission after idle can miss the 120 Hz deadline even with
    // resident pages. Submit a small offscreen tile while the WebView resolves
    // the gesture. Neither the popup nor the visible page is invalidated here.
    private var tileRenderer: HardwareRenderer? = null
    private var tiles: ImageReader? = null
    private var warmTile: (() -> Unit)? = null

    internal val hasSwipePair get() = !disposed && pages.size >= 2
    internal val canPrepareAhead get() = !disposed && maxPages > 3

    override fun prepareSwipe() {
        if (!hasSwipePair) return
        uploads?.post {
            if (disposed) return@post
            try {
                warmTile?.invoke()
            } catch (error: Exception) {
                releaseWarmup()
                Log.w("ReadestPaper", "Swipe warm-up skipped: ${error.message}")
            }
        }
    }

    private fun releaseWarmup() {
        warmTile = null
        tileRenderer?.destroy(); tileRenderer = null
        tiles?.close(); tiles = null
    }

    private fun uploadWorker(): Handler = uploads ?: HandlerThread("ReadestPaperUpload", Process.THREAD_PRIORITY_DISPLAY)
        .apply { start() }.let { Handler(it.looper) }.also { uploads = it }

    private fun warmUp() {
        uploadWorker().apply {
            post {
                if (disposed) return@post
                try {
                    val size = 128
                    val edge = size.toFloat()
                    val reader = ImageReader.newInstance(size, size, PixelFormat.RGBA_8888, 2,
                        HardwareBuffer.USAGE_GPU_COLOR_OUTPUT or HardwareBuffer.USAGE_GPU_SAMPLED_IMAGE)
                    tiles = reader
                    reader.setOnImageAvailableListener({ it.acquireLatestImage()?.close() }, this)
                    val page = BitmapShader(Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.WHITE) },
                        Shader.TileMode.CLAMP, Shader.TileMode.CLAMP)
                    val table = Bitmap.createBitmap(1, 2, Bitmap.Config.RGBA_F16, false, ColorSpace.get(ColorSpace.Named.LINEAR_EXTENDED_SRGB))
                    val curl = RuntimeShader(CURL_SHADER).apply {
                        setInputShader("uFront", page); setInputShader("uBack", page)
                        setCurlPose(edge, edge, CylindricalCurlMath.params(edge, 0.5f, 0.5f, 2), 2, false)
                    }
                    val flip = RuntimeShader(FLIP_SHADER).apply {
                        setInputShader("uFront", page); setInputShader("uBack", page)
                        setInputBuffer("uLut", BitmapShader(table, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP))
                        setFloatUniform("uSize", 1f, 1f); setColorUniform("uPaper", Color.WHITE)
                    }
                    val root = RenderNode("ReadestPaperWarmUp").apply { setPosition(0, 0, size, size) }
                    val paint = Paint(0).apply { shader = curl; blendMode = BlendMode.SRC }
                    val renderer = HardwareRenderer()
                    tileRenderer = renderer
                    renderer.isOpaque = true
                    renderer.setSurface(reader.surface)
                    renderer.setContentRoot(root)
                    fun drawTile(first: Boolean) {
                        root.beginRecording(size, size).apply {
                            drawRect(0f, 0f, edge, edge, paint)
                            if (first) drawRect(0f, 0f, 1f, 1f, Paint().apply { shader = flip })
                        }
                        root.endRecording()
                        renderer.createRenderRequest().syncAndDraw()
                    }
                    drawTile(true)
                    warmTile = { drawTile(false) }
                } catch (error: Throwable) {
                    releaseWarmup()
                    Log.w("ReadestPaper", "RuntimeShader warm-up skipped: ${error.message}")
                }
            }
        }
    }

    companion object {

        private fun RuntimeShader.setCurlPose(w: Float, h: Float, curl: CylindricalCurlMath.Params,
                                              columns: Int, rtl: Boolean, bind: Boolean = true) {
            if (bind) {
                setFloatUniform("uSize", w, h)
                setFloatUniform("uMirror", if (rtl) 1f else 0f)
                setFloatUniform("uSpread", if (columns >= 2) 1f else 0f)
                setFloatUniform("uOrigin", curl.origin)
                setFloatUniform("uRoll", CylindricalCurlMath.ROLL)
                setFloatUniform("uTrig", CylindricalCurlMath.COS_ROLL, CylindricalCurlMath.SIN_ROLL)
                setFloatUniform("uPerspective", 2f / (7f * w))
            }
            setFloatUniform("uFold", curl.fold)
            setFloatUniform("uNormal", curl.nx, curl.ny)
            setFloatUniform("uRadius", curl.radius)
            setFloatUniform("uFlat", curl.flat)
            setFloatUniform("uRollLimit", CylindricalCurlMath.projectedRollLimit(w, h, curl))
            setFloatUniform("uFlap", curl.radius * (1f - CylindricalCurlMath.COS_ROLL), curl.flat + curl.radius * CylindricalCurlMath.SIN_ROLL,
                curl.flat + curl.arcLen, 1f / maxOf(curl.arcLen, 1e-6f))
        }

        private fun compile(source: String) = runCatching { RuntimeShader(source) }
            .onFailure { Log.w("ReadestPaper", "RuntimeShader unavailable: ${it.message}") }.getOrNull()

        /**
         * [NativePaperView]'s curl, inverted per pixel: the ray through a pixel under
         * VERTEX's perspective (depth = 2z / 7w) meets the flat sheet, the cylinder through
         * [NativePaperMesh]'s hinges and the tilted flap; the nearest hit wins. FRAGMENT's
         * back tint, fold shade and lifted-edge border follow. The mesh's winding marks a
         * face as back where the ray meets the roll's outside: the upper root and the flap.
         */
        private const val CURL_SHADER = """
            uniform shader uFront;
            uniform shader uBack;
            uniform float2 uSize;
            uniform float uMirror;
            uniform float uSpread;
            uniform float uOrigin;
            uniform float uFold;
            uniform float2 uNormal;
            uniform float uRadius;
            uniform float uFlat;
            uniform float uRoll;
            uniform float2 uTrig;
            uniform float uPerspective;
            uniform float uRollLimit;
            uniform float4 uFlap; // zEnd, rollX, flatPlusArc, invArcLen

            float leafSdf(float2 q) {
                return min(min(q.x - uOrigin, uSize.x - q.x), min(q.y, uSize.y - q.y));
            }

            half3 flatBase(float2 fragCoord, float x, float d0) {
                if ((uSpread > 0.5 && x <= uOrigin) || (x >= uOrigin && d0 <= uFlat)) {
                    return uFront.eval(fragCoord).rgb;
                }
                return uBack.eval(fragCoord).rgb;
            }

            half3 shadePaper(float2 q, float shade, float back, float z) {
                half3 rgb;
                if (uSpread > 0.5 && back > 0.5) {
                    float2 uv = float2(uMirror > 0.5 ? q.x : uSize.x - q.x, q.y);
                    rgb = uBack.eval(clamp(uv, float2(0.0), uSize)).rgb;
                } else {
                    float2 uv = float2(uMirror > 0.5 ? uSize.x - q.x : q.x, q.y);
                    rgb = uFront.eval(clamp(uv, float2(0.0), uSize)).rgb;
                    rgb = mix(rgb, mix(half3(0.5), rgb, half(0.6)), half(back));
                }
                rgb = mix(rgb, half3(0.5), half(shade));
                if (z > 10.0) {
                    float2 edge = min(q, uSize - q) * 0.5;
                    rgb = mix(rgb, half3(0.5), half(0.4 * clamp(1.0 - min(edge.x, edge.y), 0.0, 1.0)));
                }
                return rgb;
            }

            // Only fractional edge coverage needs another layer behind it.
            bool composite(inout half3 accum, inout float remain, half3 rgb, float mask) {
                if (mask >= 0.999) {
                    accum += half(remain) * rgb;
                    return true;
                }
                accum += half(remain * mask) * rgb;
                remain *= 1.0 - mask;
                return remain <= 0.001;
            }

            bool rollLayer(inout half3 accum, inout float remain, float2 P, float2 V,
                           float D0, float vd, float z, float back, float sil) {
                float D = D0 + z * vd;
                float phi = atan(D, uRadius - z);
                if (phi < 0.0 || phi > uRoll) return false;
                float s = uFlat + uRadius * phi;
                float2 q = P + z * V + uNormal * (s - uFlat - D);
                float mask = clamp(leafSdf(q) + 0.5, 0.0, 1.0) * sil;
                if (mask <= 0.0) return false;
                float shade = max(0.0, 0.25 - abs(0.25 - min(s * uFlap.w, 1.0) * 0.5));
                return composite(accum, remain, shadePaper(q, shade, back, z), mask);
            }

            half4 main(float2 fragCoord) {
                float2 P = float2(uMirror > 0.5 ? uSize.x - fragCoord.x : fragCoord.x, fragCoord.y);
                float d0 = dot(P - float2(uFold, uSize.y * 0.5), uNormal);
                if (uSpread > 0.5 && uRadius < 0.0001) {
                    float2 q = P - 2.0 * d0 * uNormal;
                    if (leafSdf(q) > -0.5) return half4(shadePaper(q, 0.0, 1.0, 0.0), 1.0);
                    return half4(flatBase(fragCoord, P.x, d0), 1.0);
                }

                if (d0 > uRollLimit) return half4(flatBase(fragCoord, P.x, d0), 1.0);
                half3 accum = half3(0.0);
                float remain = 1.0;
                float2 V = uPerspective * float2(uSize.x * 0.5 - P.x, uSize.y - P.y);
                float vd = dot(V, uNormal);
                float t = (d0 + uFlap.x * vd - uFlap.y) / (uTrig.x - uTrig.y * vd);
                if (t >= 0.0) {
                    float z = uFlap.x + t * uTrig.y;
                    float2 q = P + z * V + uNormal * (uFlap.z + t - (d0 + z * vd));
                    float mask = clamp(leafSdf(q) + 0.5, 0.0, 1.0);
                    if (mask > 0.0 && composite(accum, remain, shadePaper(q, 0.0, 1.0, z), mask)) {
                        return half4(accum, 1.0);
                    }
                }

                float D0 = d0 - uFlat;
                float A = 1.0 + vd * vd;
                float B = uRadius - D0 * vd;
                float disc = B * B - A * D0 * D0;
                if (disc >= 0.0) {
                    float sq = sqrt(disc);
                    float sil = clamp(disc / max(2.0 * uRadius * A, 1.0) + 0.5, 0.0, 1.0);
                    if (rollLayer(accum, remain, P, V, D0, vd, (B + sq) / A, 1.0, sil)) return half4(accum, 1.0);
                    if (rollLayer(accum, remain, P, V, D0, vd, (B - sq) / A, 0.0, sil)) return half4(accum, 1.0);
                }
                return half4(accum + half(remain) * flatBase(fragCoord, P.x, d0), 1.0);
            }
        """

        /** [NativePaperView]'s FLIP_FRAGMENT and SHADOW_FRAGMENT, reading each column from [PageFlipLut]. */
        private const val FLIP_SHADER = """
            uniform shader uFront;
            uniform shader uBack;
            uniform shader uLut;
            uniform float2 uSize;
            uniform float uMirror;
            layout(color) uniform half4 uPaper;

            half4 main(float2 fragCoord) {
                float column = uMirror > 0.5 ? uSize.x - fragCoord.x : fragCoord.x;
                half4 lut = uLut.eval(float2(column, 0.5));
                if (lut.b < 0.25) return half4(uBack.eval(fragCoord).rgb * lut.g, 1.0);
                if (lut.b < 0.65) return half4(uPaper.rgb * lut.g, 1.0);
                half4 low = uLut.eval(float2(column, 1.5));
                float material = float(lut.r) + float(low.r) / 2048.0;
                float scale = float(lut.b) + float(low.g) / 2048.0;
                float sourceX = uMirror > 0.5 ? 1.0 - material : material;
                float sourceY = 0.5 + (fragCoord.y / uSize.y - 0.5) * scale;
                return half4(uFront.eval(clamp(float2(sourceX, sourceY), float2(0.0), float2(1.0)) * uSize).rgb * lut.g, 1.0);
            }
        """
    }
}
