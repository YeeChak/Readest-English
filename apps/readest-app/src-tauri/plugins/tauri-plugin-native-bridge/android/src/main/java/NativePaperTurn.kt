package com.readest.native_bridge

import android.app.Activity
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Rect
import android.graphics.drawable.ColorDrawable
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import android.view.Choreographer
import android.view.Gravity
import android.view.InputDevice
import android.view.MotionEvent
import android.view.PixelCopy
import android.view.WindowManager
import android.webkit.WebView
import android.widget.PopupWindow
import androidx.annotation.ChecksSdkIntAtLeast
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import app.tauri.annotation.InvokeArg
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import java.util.concurrent.ConcurrentHashMap
import kotlin.math.abs
import kotlin.math.roundToInt
import org.json.JSONException
import org.json.JSONObject

@InvokeArg
class NativePaperArgs {
    var op = ""
    var owner = 0
    var generation = 0
    var requestId = 0
    var turnId = 0
    var released = false
    var key = ""
    var destination = ""
    var idleNeighbor = ""
    var idleReplace = ""
    var previous = ""; var next = ""
    var screenX = -1f; var screenY = -1f
    var downTime: Long? = null
    var x = 0f; var y = 0f; var width = 0f; var height = 0f
    var forward = true; var rtl = false
    var progress = 0f; var grabY = 0.5f
    var commit = false; var velocity = 0f
    var columns = 1
    var flip = false
    var allowActive = false
    var keepCover = false
}

/** A one-way preview hint, never a general command channel. Only the app's
 * main document may offer keys. A book frame can share the app origin. */
internal fun addPaperPreviewChannel(webView: WebView, offer: (WebMessageCompat) -> Unit) {
    if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return
    WebViewCompat.addWebMessageListener(
        webView, "readestPaperPreview", setOf("http://tauri.localhost"),
    ) { _, message, _, isMainFrame, _ ->
        if (!isMainFrame || message.type != WebMessageCompat.TYPE_STRING) return@addWebMessageListener
        offer(message)
    }
}

/** Read-only recovery for a delayed bridge reply. No command, page content
 * or screenshot crosses this channel. Only the trusted top document can ask. */
internal fun addPaperStatusChannel(webView: WebView, read: (String, (JSObject) -> Unit) -> Unit) {
    if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return
    WebViewCompat.addWebMessageListener(
        webView, "readestPaperStatus", setOf("http://tauri.localhost"),
    ) { _, message, _, isMainFrame, reply ->
        if (!isMainFrame || message.type != WebMessageCompat.TYPE_STRING) return@addWebMessageListener
        val ticket = message.data?.takeIf { it.length <= 80 } ?: return@addWebMessageListener
        read(ticket) { result ->
            try {
                reply.postMessage(JSONObject().put("ticket", ticket).put("result", result).toString())
            } catch (_: RuntimeException) {
                // The document detached. The normal invoke must still finish.
            }
        }
    }
}

/** The JS queue serializes start, animate and finish. Retain just its last
 * step on the UI thread, never a reference to the original bridge Invoke. */
private class PaperReceipt(args: NativePaperArgs) {
    val ticket = "${args.owner}/${args.generation}/${args.turnId}/${args.op}/${args.requestId}"
    private var result: JSObject? = null
    private var waiting: ((JSObject) -> Unit)? = null

    fun read(reply: (JSObject) -> Unit) {
        val completed = result
        if (completed != null) reply(completed) else waiting = reply
    }

    fun resolve(value: JSObject) {
        result = value
        val reply = waiting
        waiting = null
        reply?.invoke(value)
    }
}

internal fun parsePaperPreview(data: String): NativePaperArgs? {
    if (data.length > 4096) return null
    return try {
        val hint = JSONObject(data)
        if (hint.has("op")) return null
        NativePaperArgs().apply {
            owner = hint.getInt("owner")
            generation = hint.getInt("generation")
            turnId = hint.getInt("turnId")
            key = hint.getString("key")
            previous = hint.optString("previous", "")
            next = hint.optString("next", "")
            columns = hint.getInt("columns")
            rtl = hint.getBoolean("rtl")
            if (hint.has("downTime")) downTime = hint.getLong("downTime")
            screenX = hint.getDouble("screenX").toFloat()
            screenY = hint.getDouble("screenY").toFloat()
            x = hint.getDouble("x").toFloat()
            y = hint.getDouble("y").toFloat()
            width = hint.getDouble("width").toFloat()
            height = hint.getDouble("height").toFloat()
        }.takeIf {
            it.columns in 1..2 && it.key.isNotEmpty() && it.x.isFinite() && it.y.isFinite() &&
                it.width.isFinite() && it.width > 0 && it.height.isFinite() && it.height > 0
        }
    } catch (_: JSONException) { null }
}

/** CSS px -> WebView px as [left, top, width, height]. The CSS viewport can
 * overhang the WebView (412.19 CSS px x 2.625 = 1082 px on a 1080 px screen).
 * PixelCopy clips that overhang and stretches the rest over the whole bitmap,
 * so the snapshot drew about 2 px larger than the live page. */
internal fun webViewRegion(x: Float, y: Float, width: Float, height: Float, density: Float,
                           viewWidth: Int, viewHeight: Int): IntArray {
    val left = (x * density).roundToInt().coerceIn(0, viewWidth)
    val top = (y * density).roundToInt().coerceIn(0, viewHeight)
    val right = ((x + width) * density).roundToInt().coerceIn(left, viewWidth)
    val bottom = ((y + height) * density).roundToInt().coerceIn(top, viewHeight)
    return intArrayOf(left, top, right - left, bottom - top)
}

// A RuntimeShader view can stay attached with its cached pages at zero alpha.
// Avoid compositing a faint full-page bitmap after the WebView has taken over.
// Keep the GL TextureView warm as before.
internal fun idlePaperAlpha(usesRuntimeShader: Boolean) = if (usesRuntimeShader) 0f else 0.004f

// The two sample strips must fit within the page. Single-page flip uses
// a different surface pose, so only the normal curl can project in portrait.
internal fun canProjectPage(columns: Int, width: Int, height: Int, flip: Boolean = false) =
    width >= 1024 && ((columns == 2 && width > height) || (columns == 1 && height > width && !flip))

internal inline fun forEachPaperStrip(w: Int, h: Int, read: (Int, Int, Int, Int) -> Unit) {
    val portrait = h > w
    if (portrait) {
        val margin = maxOf(112, h / 20)
        for (i in 1..3) {
            val x = w * i / 4
            read(x, margin, 1, 512)
            read(x, h - margin - 512, 1, 512)
        }
    }
    val rows = if (portrait) 6 else 12
    for (i in 0 until rows) {
        val x = (if (i % 2 == 0) w / 4 else w * 3 / 4) - 256
        val y = if (portrait) h * (i + 1) / 7 else h * (2 + i) / 15
        read(x, y, 512, 1)
    }
}

// The paginator knows the layout. Android must not substitute a different
// eviction if that sheet disappeared while uploading the replacement.
internal fun canAdmitIdlePage(keys: Set<String>, capacity: Int, replace: String,
                              current: String?, destination: String?) =
    capacity > 3 && (keys.size < capacity ||
        (replace.isNotEmpty() && replace != current && replace != destination && replace in keys))

/** A brisk drag past the middle can finish while the next sheet is still
 * being requested. Shorten only its settling tail, continuously with speed
 * and distance. The release pose, direction and commit decision are unchanged. */
internal fun paperSwipeDuration(normalMs: Float, remaining: Float, widthsPerSecond: Float,
                                tailMs: Float = 95f): Float {
    if (normalMs <= tailMs || remaining >= 0.75f || widthsPerSecond <= 1.5f) return normalMs
    val speed = ((widthsPerSecond - 1.5f) / 1.5f).coerceAtMost(1f)
    val travel = ((0.75f - remaining) * 4f).coerceAtMost(1f)
    return normalMs - (normalMs - tailMs) * speed * travel
}

/** Account for time already spent between the physical lift and first
 * settle frame. Cap the lead to keep even a delayed first pose curved. */
internal fun paperReleaseElapsed(liftNanos: Long, frameNanos: Long, normalMs: Float, duration: Float): Float {
    if (liftNanos <= 0 || frameNanos <= liftNanos || duration >= normalMs) return 0f
    val waited = (frameNanos - liftNanos) / 1_000_000f
    return minOf(waited, normalMs - duration, minOf(16f, duration * 0.2f))
}

/** At most one offscreen tile per contact. Warming never authorises a preview. */
internal class PaperSwipeWarmup {
    private var downTime = -1L
    private var nextAllowed = 0L
    private var confirmedAt = -1L
    private var liftedAt = -1L
    private var travel = 0f
    private var repeatInterval = Long.MAX_VALUE
    private var armed = false

    fun confirmed(time: Long) { confirmedAt = time }

    // A cold sheet may arrive after UP. Keep just the last single-pointer
    // release until Android receives the matching commit, never a preview.
    fun lift(time: Long, dx: Float, dy: Float) {
        if (downTime < 0L || time < downTime || abs(dx) <= abs(dy)) return
        liftedAt = time
        travel = dx
    }

    fun confirmBuffered(leftward: Boolean) {
        if (liftedAt >= 0L && (travel < 0f) == leftward) confirmed(liftedAt)
        liftedAt = -1L
    }

    // Only the sustained swipe path can run out of idle prefetch time.
    // Leave the moving surface alone for single turns and reading pauses.
    val isFastRepeat get() = repeatInterval < 430L

    fun down(time: Long, ready: Boolean = false, displayWoke: Boolean = false): Boolean {
        // Measure between presses, not bridge replies. When presses are
        // ~430 ms apart, a 95 ms settle can leave PixelCopy in flight at
        // the next DOWN. Ease back to the isolated tail by 530 ms.
        val interval = time - downTime
        val repeat = confirmedAt >= 0 && time >= confirmedAt && interval > 0L
        repeatInterval = if (repeat) interval else Long.MAX_VALUE
        downTime = time
        liftedAt = -1L
        armed = time >= nextAllowed
        // Only the next press after a confirmed curl can warm early. After a
        // reading pause, overlap the tile with an accepted display wake.
        val warm = repeat && (time - confirmedAt <= 2000L || displayWoke)
        confirmedAt = -1L
        return ready && warm && claim(time)
    }

    fun duration(normalMs: Float, remaining: Float, widthsPerSecond: Float,
                 landscapeHz: Float = 0f, buffered: Boolean = false): Float {
        // A page that was not ready at lift has shown no drag yet. Preserve
        // the full single turn and at least the normal 60 ms repeat animation.
        if (buffered && landscapeHz < 90f) return normalMs
        val single = if (buffered) normalMs else 95f
        // A wide sheet has less time to finish copying before the next fast
        // stroke. Keep at least five refresh intervals for the curl to settle
        // and blend back to the ordinary repeat timing as the reader slows.
        val tailMs = when {
            repeatInterval >= 530L -> single
            repeatInterval >= 430L -> 60f + (single - 60f) * (repeatInterval - 430L) / 100f
            !buffered && landscapeHz >= 90f -> {
                val fast = maxOf(40f, 5000f / landscapeHz)
                fast + (60f - fast) * (repeatInterval - 350L).coerceAtLeast(0L) / 80f
            }
            else -> 60f
        }
        return paperSwipeDuration(normalMs, remaining, widthsPerSecond, tailMs)
    }

    fun cancel() {
        armed = false
        downTime = -1L
        liftedAt = -1L
        confirmedAt = -1L
        repeatInterval = Long.MAX_VALUE
    }

    fun move(time: Long, dx: Float, dy: Float): Boolean {
        if (abs(dx) < 6f || abs(dx) <= abs(dy)) return false
        return claim(time)
    }

    fun claim(time: Long): Boolean {
        if (!armed || time - downTime !in 0L..100L) return false
        armed = false
        nextAllowed = time + 250
        return true
    }
}

/** A native preview can only follow an authorised, still-current contact.
 * Coordinates and the 15px fallback are in the same CSS units as the reader. */
internal class PaperSwipeIntent {
    private var downTime = -1L
    private var screenX = 0f
    private var screenY = 0f
    var offered: NativePaperArgs? = null
        private set

    fun down(time: Long, x: Float, y: Float) {
        offered = null
        downTime = time
        screenX = x; screenY = y
    }

    fun cancel() { downTime = -1L; offered = null }

    private fun fresh(time: Long) = downTime >= 0 && time - downTime in 0L..80L

    fun matches(time: Long, x: Float, y: Float, contactTime: Long? = null) =
        fresh(time) && (contactTime == null || contactTime == downTime) &&
            abs(x - screenX) <= 2f && abs(y - screenY) <= 2f

    // Both native DOWN and DOM touchstart can offer the same pair. Avoid
    // decoding the second message on the UI thread, but let it rescue a miss.
    inline fun offer(now: () -> Long, read: () -> NativePaperArgs?, accept: (NativePaperArgs) -> Boolean): Boolean {
        if (offered != null || !fresh(now())) return false
        val hint = read() ?: return false
        // A UI thread pause during decoding must not extend the preview window.
        if (!matches(now(), hint.screenX, hint.screenY, hint.downTime) || !accept(hint)) return false
        offered = hint
        return true
    }

    fun direction(time: Long, dx: Float, dy: Float): Int {
        if (!fresh(time)) return 0
        if (abs(dy) >= 8f && abs(dy) > abs(dx)) cancel()
        if (abs(dx) < 15f || abs(dx) <= abs(dy) * 1.5f) return 0
        return if (dx < 0f) -1 else 1
    }
}

/** Only an exact match may keep the synchronous preview visible through start. */
internal fun NativePaperArgs.continuesAs(start: NativePaperArgs, direction: Int): Boolean {
    if (direction == 0 || start.released || start.flip || owner != start.owner ||
        generation != start.generation || turnId != start.turnId || key != start.key ||
        rtl != start.rtl || columns != start.columns) return false
    val ahead = (direction < 0) != rtl
    return start.forward == ahead && start.destination == (if (ahead) next else previous)
}

internal fun canLowerCover(active: Boolean, animating: Boolean, sameIdleTurn: Boolean = false) =
    sameIdleTurn || (!active && !animating)

internal fun coverWatchdogReady(active: Boolean, animating: Boolean, dragging: Boolean, capturing: Boolean) =
    canLowerCover(active, animating) && !dragging && !capturing

/** Visual state, frame commit and timeout callbacks all run on the UI thread. */
internal class PaperPresentation(private val cleanup: () -> Unit, private val action: () -> Unit) : Runnable {
    var fired = false
        private set

    fun cancel() {
        if (fired) return
        fired = true
        cleanup()
    }

    override fun run() {
        if (fired) return
        cancel()
        action()
    }
}

/** Keep live captures and a bounded window for aborts arriving after upload.
 * Only isLatest runs on the upload thread, all mutations run on the UI thread. */
internal class PaperCaptureHistory {
    class Request(val id: Int, val key: String) {
        var uploadStarted = false
        var copyTurn: Int? = null
        var copyDraw = 0L
        var spreadSample: Int? = null

        fun sameDraw(draw: Long) = copyDraw > 0L && copyDraw == draw
    }

    private val latest = ConcurrentHashMap<String, Request>()
    private val requests = mutableMapOf<Int, Request>()
    private val uploaded = LinkedHashSet<Request>()

    fun start(id: Int, key: String): Request {
        val request = Request(id, key)
        latest.put(key, request)?.let { forget(it) }
        requests[id] = request
        return request
    }

    operator fun get(id: Int) = requests[id]
    fun isLatest(request: Request) = latest[request.key] === request

    // A successful PixelCopy can still contain the previous window buffer.
    // Ambiguous pages (including two blanks) must use the ordinary preview.
    fun hasSpreadSamples(current: String, destination: String) =
        latest[current]?.spreadSample != null && latest[destination]?.spreadSample != null

    fun distinctSpread(request: Request, current: String, destination: String): Boolean {
        val sample = request.spreadSample ?: return false
        // Idle preparation visits both directions under one cover. The last
        // window buffer can also belong to the opposite neighbour or projection.
        return hasSpreadSamples(current, destination) &&
            latest.values.none { it !== request && it.spreadSample == sample }
    }

    /** A submitted copy can race the next touch. Keep it only while its source
     * window still shows the same draw, or once we already own the pixels. */
    fun canRetain(id: Int, key: String, turn: Int, draw: Long = 0L): Boolean {
        val request = requests[id] ?: return false
        return request.key == key && request.copyTurn == turn && isLatest(request) &&
            (request.uploadStarted || request.sameDraw(draw))
    }

    fun rememberUpload(request: Request) {
        if (!isLatest(request)) return
        uploaded.add(request)
        if (uploaded.size > 32) forget(uploaded.first())
    }

    fun forget(request: Request) {
        latest.remove(request.key, request)
        if (requests[request.id] === request) requests.remove(request.id)
        uploaded.remove(request)
    }

    fun clear() {
        latest.clear()
        requests.clear()
        uploaded.clear()
    }
}

/** Only idle buffers are owned here. PixelCopy and uploads return theirs later,
 * possibly on a worker after the Activity has stopped. */
internal class PaperStagingPool<T : Any>(private val recycle: (T) -> Unit) {
    val idle = ArrayDeque<T>(2)
    private var stopped = false

    fun setActivityStopped(value: Boolean) = synchronized(idle) {
        stopped = value
        if (value) clear()
    }

    fun clear() = synchronized(idle) {
        while (idle.isNotEmpty()) recycle(idle.removeLast())
    }

    inline fun release(buffer: T, reusable: (T) -> Boolean) = synchronized(idle) {
        if (!stopped && idle.size < 2 && reusable(buffer)) idle.addLast(buffer)
        else recycle(buffer)
    }
}

/** Lossless native pages -> resident GL textures -> native touch/vsync.
 * Only commands, page identities and completion acknowledgements cross IPC. */
internal class NativePaperTurn(
    private val activity: Activity,
    private val webView: WebView,
    private val staging: PaperStagingPool<Bitmap> = PaperStagingPool(Bitmap::recycle),
) {
    private val main = Handler(Looper.getMainLooper())
    private val choreographer = Choreographer.getInstance()
    private var view: PaperSurface? = null
    // A device whose AGSL does not compile draws every turn with GL.
    private var runtimeUnavailable = false
    private var popup: PopupWindow? = null
    @Volatile private var owner = 0
    @Volatile private var generation = 0
    @Volatile private var active = false
    // Read with `current` and `destination` by a speculative capture's `valid()`
    // on the surface's upload thread.
    @Volatile private var dragging = false
    @Volatile private var turnId = 0
    private var bufferedRelease = false
    @Volatile private var dirtyAfterFinish = false
    @Volatile private var current = ""
    @Volatile private var destination = ""
    private var forward = true
    private var rtl = false
    private var progress = 0f
    private var grabY = 0.5f
    private var width = 1
    private var height = 1
    private val stagingBitmaps = staging.idle
    private var disposed = false
    private val swipeWarmup = PaperSwipeWarmup()
    private var finger = false
    // A short tap may end before a delayed WebView frame callback runs.
    @Volatile private var contactSinceStart = false
    private var liftNanos = 0L
    @Volatile private var trackNativeTouch = false
    private var downX = 0f; private var downY = 0f
    private var lastX = 0f; private var lastY = 0f
    private var drawScheduled = false
    @Volatile private var cancelled = false
    private var completeRequested = false
    private var animation: Choreographer.FrameCallback? = null
    private var animationPending: Pending? = null
    private var animationTarget = 0f
    // Page Flip: the sheet's physics run here; the view only draws its frames.
    private val flip = PageFlipModel()
    private val flipFrame = FloatArray(PageFlipModel.FRAME_SIZE)
    private var flipping = false
    private var flipVisible = true
    private var flipGrabX = 0.9
    private var regionX = 0; private var regionY = 0
    private val pending = LinkedHashSet<Pending>()
    private val captures = ConcurrentHashMap<Int, Pending>()
    private val captureHistory = PaperCaptureHistory()
    private val sampleRow = IntArray(512)
    private val abortedRequests = LinkedHashSet<String>()

    private val idleAlpha get() = idlePaperAlpha(view?.usesRuntimeShader == true)

    private val coverWatchdog = object : Runnable {
        override fun run() {
            if (!coverWatchdogReady(active, animationPending != null, dragging, captures.isNotEmpty())) {
                main.postDelayed(this, 1200)
                return
            }
            Log.w("NativePaperTurn", "Releasing idle cover for turn $turnId")
            setCoverAlpha(idleAlpha)
        }
    }

    private fun setCoverAlpha(alpha: Float) {
        main.removeCallbacks(coverWatchdog)
        val host = view?.host ?: return
        host.alpha = alpha
        if (alpha > idleAlpha) main.postDelayed(coverWatchdog, 1200)
    }

    private fun lowerIdleCover(sameIdleTurn: Boolean = false) {
        if (canLowerCover(active, animationPending != null, sameIdleTurn)) setCoverAlpha(idleAlpha)
    }

    private fun acquireStagingBitmap(w: Int, h: Int): Bitmap {
        synchronized(stagingBitmaps) {
            while (stagingBitmaps.isNotEmpty()) {
                val bitmap = stagingBitmaps.removeLast()
                if (!bitmap.isRecycled && bitmap.isMutable && bitmap.config == Bitmap.Config.ARGB_8888) {
                    // Only the idle pool owns these pixels. A rotation swaps the
                    // dimensions without increasing the next full PixelCopy's size.
                    if (bitmap.width == h && bitmap.height == w && w != h) {
                        bitmap.reconfigure(w, h, Bitmap.Config.ARGB_8888)
                    }
                    if (bitmap.width == w && bitmap.height == h) return bitmap.apply { setHasAlpha(false) }
                }
                bitmap.recycle()
            }
        }
        return Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888).apply { setHasAlpha(false) }
    }

    // Uploads release on a worker. Only buffers no longer referenced by a page can return.
    private fun releaseStagingBitmap(bitmap: Bitmap) {
        if (bitmap.isRecycled) return
        staging.release(bitmap) {
            !disposed && it.isMutable && it.config == Bitmap.Config.ARGB_8888 &&
                it.width == width && it.height == height
        }
    }

    private fun disposeStagingBitmaps() = synchronized(stagingBitmaps) {
        disposed = true
        staging.clear()
    }

    private var receipt: PaperReceipt? = null

    internal fun readStatus(ticket: String, reply: (JSObject) -> Unit) {
        receipt?.takeIf { it.ticket == ticket }?.read(reply)
    }

    private fun pendingCommand(args: NativePaperArgs, complete: (JSObject?, String?) -> Unit): Pending {
        if (args.requestId <= 0 || args.owner != owner ||
            (args.op != "start" && args.op != "animate" && args.op != "finish")) return Pending(complete)
        val step = PaperReceipt(args)
        receipt = step
        return Pending { result, error ->
            if (receipt === step) {
                if (error == null && result != null) step.resolve(result) else receipt = null
            }
            complete(result, error)
        }
    }

    private inner class Pending(val complete: (JSObject?, String?) -> Unit) {
        @Volatile var live = true
        var presentation: PaperPresentation? = null
        private val deadline = Runnable { if (live) failAll("Native page frame timed out") }
        init { pending.add(this); main.postDelayed(deadline, 3000) }
        /** Complete a bridge request once and remove its timeout. */
        fun resolve(result: JSObject = JSObject()) {
            if (!live) return
            live = false; main.removeCallbacks(deadline); pending.remove(this)
            presentation?.cancel()
            complete(result, null)
        }
        /** Reject a bridge request once and remove its timeout. */
        fun reject(message: String) {
            if (!live) return
            live = false; main.removeCallbacks(deadline); pending.remove(this)
            presentation?.cancel()
            complete(null, message)
        }
    }

    /** Tear down the failed scene and reject every outstanding request. */
    private fun failAll(message: String) {
        receipt = null
        dropPreview()
        main.removeCallbacks(coverWatchdog)
        disposeStagingBitmaps()
        animation?.let { choreographer.removeFrameCallback(it) }; animation = null
        animationPending = null; active = false; dragging = false; cancelled = true
        popup?.dismiss(); popup = null
        view?.onFailure = null; view?.dispose(); view = null
        pending.toList().forEach { it.reject(message) }
        captures.clear(); captureHistory.clear()
    }

    /** Wait for the live WebView visual state and committed window frame before handoff. */
    private fun presented(p: Pending, action: () -> Unit) {
        if (!webView.isAttachedToWindow || activity.isDestroyed || activity.isFinishing) {
            failAll("WebView not available for native paper"); return
        }
        // A settled or hidden WebView may never submit another frame. Bound
        // both waits and unregister the losing callback on abort or timeout.
        var observer: android.view.ViewTreeObserver? = null
        lateinit var once: PaperPresentation
        once = PaperPresentation({
            main.removeCallbacks(once)
            if (Build.VERSION.SDK_INT >= 29) observer?.takeIf { it.isAlive }?.unregisterFrameCommitCallback(once)
            p.presentation = null
        }) { if (p.live) action() }
        p.presentation = once
        main.postDelayed(once, 250)
        webView.postVisualStateCallback(0L, object : WebView.VisualStateCallback() {
            override fun onComplete(id: Long) {
                if (!p.live || once.fired) return
                if (Build.VERSION.SDK_INT >= 29 && webView.isHardwareAccelerated) {
                    observer = webView.viewTreeObserver
                    observer?.registerFrameCommitCallback(once)
                } else webView.postOnAnimation { if (!once.fired) webView.postOnAnimation(once) }
                webView.invalidate()
            }
        })
    }

    /** RuntimeShader draws in the UI traversal. GL still needs the extra frame. */
    private fun painted(p: Pending, action: () -> Unit) {
        val runtime = view?.usesRuntimeShader == true
        webView.postOnAnimation {
            if (runtime) {
                if (p.live) action()
            } else webView.postOnAnimation { if (p.live) action() }
        }
    }

    /** Convert the command's CSS rect to WebView pixels, clipped to the WebView. */
    private fun region(args: NativePaperArgs) = webViewRegion(args.x, args.y, args.width, args.height,
        webView.resources.displayMetrics.density, webView.width, webView.height)

    /** Create or resize the native cover, refusing a competing owner during an active turn. */
    private fun ensureRegion(args: NativePaperArgs, keep: Pending): Boolean {
        if (owner != args.owner) {
            // A competing idle capture must not tear down the active reader.
            if (active) return false
            main.removeCallbacks(coverWatchdog)
            pending.toList().filter { it !== keep }.forEach { it.resolve(JSObject().put("ready", false).put("cancelled", true)) }
            captures.clear(); captureHistory.clear()
            popup?.dismiss(); view?.onFailure = null; view?.dispose(); popup = null; view = null
            owner = args.owner; generation = args.generation
        }
        val (x, y, w, h) = region(args)
        // A capture during a committed settle keeps the playing cover where it
        // is, and an empty region refuses only that capture.
        if (active && args.allowActive && view != null) return w > 0 && h > 0
        check(w > 0 && h > 0) { "Empty native page region" }
        // An attached popup and PixelCopy both use the app window's origin.
        // Screen coordinates would add the freeform window offset twice.
        val location = IntArray(2); webView.getLocationInWindow(location)
        val left = location[0] + x
        val top = location[1] + y
        if (view == null) {
            val canvas = createSurface().apply {
                host.alpha = idlePaperAlpha(usesRuntimeShader)
                onFailure = { failAll("Native paper GL: ${it.message}") }
            }
            view = canvas
            popup = PopupWindow(canvas.host, w, h, false).apply {
                animationStyle = 0; enterTransition = null; exitTransition = null
                isTouchable = false; isClippingEnabled = false
                // Stay under the keyboard: Android drops IME touches that pass through this window (#7171).
                inputMethodMode = PopupWindow.INPUT_METHOD_NEEDED
                softInputMode = WindowManager.LayoutParams.SOFT_INPUT_ADJUST_NOTHING
                setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
                showAtLocation(webView, Gravity.TOP or Gravity.LEFT, left, top)
            }
        } else popup?.update(left, top, w, h)
        synchronized(stagingBitmaps) {
            width = w; height = h; disposed = false
        }
        regionX = x; regionY = y
        return true
    }

    /** Both layouts use the same surface across relayouts. */
    @ChecksSdkIntAtLeast(api = 33)
    private fun wantsRuntime() = Build.VERSION.SDK_INT >= 33 && !runtimeUnavailable

    private fun createSurface(): PaperSurface {
        if (wantsRuntime()) {
            val runtime = NativePaperRuntimeView(activity)
            if (runtime.isUsable) return runtime
            runtime.dispose(); runtimeUnavailable = true
        }
        return NativePaperView(activity)
    }

    /** Dispatch an owner-scoped bridge command and settle its completion callback. */
    fun command(args: NativePaperArgs, invoke: Invoke) {
        command(args) { result, error -> if (error != null) invoke.reject(error) else invoke.resolve(result ?: JSObject()) }
    }

    /** Dispatch an owner-scoped bridge command and settle its completion callback. */
    internal fun command(args: NativePaperArgs, complete: (JSObject?, String?) -> Unit) {
        val p = pendingCommand(args, complete)
        try {
            if (args.op == "prime") {
                prime { args }
                p.resolve()
                return
            }
            // IPC calls may reach Android out of order, including before this
            // reader has created its first surface. Retain owner-scoped aborts.
            if (args.op == "abortCapture") {
                abortedRequests.add("${args.owner}:${args.requestId}")
                while (abortedRequests.size > 64) abortedRequests.remove(abortedRequests.first())
                if (args.owner != owner) { p.resolve(); return }
            }
            if (args.op == "capture") {
                // A drag projection belongs only to the already opaque scene.
                // Reject late requests before they can seize a new owner's surface.
                if (args.turnId != 0 && (args.owner != owner || args.generation != generation ||
                        view?.usesRuntimeShader != true || !canStageSpread(args))) {
                    p.resolve(JSObject().put("ready", false)); return
                }
                if (args.idleNeighbor.isNotEmpty() && (args.owner != owner || args.generation != generation ||
                        !canPrepareAhead() || view?.host?.alpha != 1f || !canStageIdle(args) ||
                        !captureHistory.hasSpreadSamples(current, args.idleNeighbor))) {
                    p.resolve(JSObject().put("ready", false)); return
                }
                // Reject obsolete work before changing the cover or scheduling a
                // WebView redraw. Generations are local to a single reader.
                if (abortedRequests.remove("${args.owner}:${args.requestId}") ||
                    (args.owner == owner && args.generation < generation)) {
                    p.resolve(JSObject().put("ready", false)); return
                }
                dropPreview()
                if (!ensureRegion(args, p)) { p.resolve(JSObject().put("ready", false)); return }
                generation = maxOf(generation, args.generation)
                capture(args, p)
                return
            }
            if (args.owner != owner) { p.resolve(JSObject().put("ready", false)); return }
            if (args.op in arrayOf("move", "animate", "complete", "cancel", "finish") && args.turnId != turnId) {
                if (args.op == "finish") lowerIdleCover()
                p.resolve(JSObject().put("ready", false).put("cancelled", true)); return
            }
            if (args.op == "start" || args.op == "cover" || args.op == "invalidate" || args.op == "cancel")
                dropPreview(keepVisible = args.op == "start" && finger &&
                    swipe.offered?.continuesAs(args, previewDirection) == true)
            generation = maxOf(generation, args.generation)
            when (args.op) {
                "abortCapture" -> {
                    // Do not delay restoration of the live page. The capture reply
                    // must still confirm a successful copy and a resident texture.
                    if (active && !cancelled && !dirtyAfterFinish && args.generation == generation &&
                        args.turnId == turnId && captureHistory.canRetain(args.requestId, args.key, turnId,
                            if (contactSinceStart) webView.drawingTime else 0L)) {
                        p.resolve(JSObject().put("retained", true))
                        return
                    }
                    captures.remove(args.requestId)?.resolve(JSObject().put("ready", false))
                    val request = captureHistory[args.requestId]
                    val surface = view
                    if (request != null && request.uploadStarted && surface != null) {
                        surface.drop(request.key, { captureHistory.isLatest(request) }) {
                            captureHistory.forget(request)
                            p.resolve()
                        }
                    } else {
                        if (request != null) captureHistory.forget(request)
                        p.resolve()
                    }
                }
                "cover" -> {
                    turnId = args.turnId
                    if (turnId == 0) contactSinceStart = finger
                    dragging = false
                    current = args.key; destination = current; forward = true; progress = 0f; grabY = 0.5f
                    flipping = false; view?.setFlip(null)
                    view!!.scene(current, current, true, false, 0f, 0.5f, 1) { error ->
                        if (!p.live) return@scene
                        if (error != null) failAll(error.message ?: "Native cover failed")
                        else { setCoverAlpha(1f); painted(p) { p.resolve() } }
                    }
                }
                "idle" -> {
                    val coveredTurn = turnId
                    // Preview restoration has reached JS, but its WebView
                    // buffer may still contain the previous neighbouring page.
                    presented(p) {
                        lowerIdleCover(turnId == coveredTurn)
                        p.resolve()
                    }
                }
                "start" -> {
                    turnId = args.turnId
                    contactSinceStart = false
                    current = args.key; destination = args.destination
                    forward = args.forward; rtl = args.rtl
                    cancelled = false; completeRequested = false
                    progress = args.progress; grabY = args.grabY
                    trackNativeTouch = finger && !args.released
                    bufferedRelease = args.released && progress > 0f
                    if (bufferedRelease) progress = progress.coerceAtMost(0.5f)
                    // A spread turns as a curl.
                    flipping = args.flip && args.columns < 2 && view?.supportsFlip == true
                    if (flipping) {
                        // A forward sheet is held where the finger took it; a
                        // backward one is taken by its free edge, off the page.
                        flipGrabX = when {
                            !forward -> 1.0
                            trackNativeTouch -> ((downX - regionX) / width).toDouble().coerceIn(0.0, 1.0).let { if (rtl) 1 - it else it }
                            else -> 0.9
                        }
                        if (args.released) flip.reset()
                        else { flip.beginDrag(flipGrabX, grabY.toDouble(), seconds()); dragFlip() }
                        pushFlip()
                    } else view?.setFlip(null)
                    if (trackNativeTouch) updateFinger()
                    view!!.scene(current, destination, forward, rtl, progress, grabY, args.columns) { error ->
                        if (!p.live) return@scene
                        if (error != null) return@scene failAll(error.message ?: "Native pages not ready")
                        if (cancelled) {
                            // A cancel that overtook scene preparation already hid
                            // the cover; animate and finish settle this scene hidden.
                            active = true; dragging = false
                        } else {
                            active = true; dragging = !bufferedRelease; setCoverAlpha(1f)
                            if (trackNativeTouch && finger && !flipping && view?.usesRuntimeShader == true)
                                swipeWarmup.confirmed(SystemClock.uptimeMillis())
                            if (trackNativeTouch && finger && updateFinger()) requestDraw()
                        }
                        // PixelCopy and WebView redraws share HWUI's RenderThread with RuntimeShader.
                        p.resolve(JSObject().put("touchTracked", !cancelled && trackNativeTouch)
                            .put("canPipelineCapture", false)
                            .put("canStageSpread", !cancelled && trackNativeTouch && swipeWarmup.isFastRepeat &&
                                canProjectPage(args.columns, width, height, flipping) &&
                                view?.usesRuntimeShader == true && captureHistory.hasSpreadSamples(current, destination))
                            .put("deferNavigation", view?.usesRuntimeShader == true))
                    }
                }
                "move" -> {
                    if (active && dragging && !finger && animationPending == null) {
                        progress = args.progress; grabY = args.grabY
                        if (flipping) dragFlip()
                        requestDraw()
                    }
                    p.resolve()
                }
                "animate" -> if (flipping) animateFlip(args, p) else animate(args, p)
                "complete" -> { completeRequested = true; p.resolve() }
                "cancel" -> {
                    dragging = false
                    cancelled = true; animationTarget = 0f
                    if (animationPending != null) completeAnimation()
                    else {
                        progress = 0f
                        if (flipping) { flip.reset(); pushFlip() }
                        setCoverAlpha(0f); requestDraw()
                    }
                    p.resolve()
                }
                "finish" -> {
                    if (args.keepCover && !dirtyAfterFinish) {
                        active = false; dragging = false
                        if (!cancelled) setCoverAlpha(1f) else setCoverAlpha(0f)
                        p.resolve(JSObject().put("coverHeld", !cancelled))
                    } else {
                        presented(p) {
                            if (args.turnId != turnId) {
                                lowerIdleCover()
                                p.resolve(JSObject().put("ready", false).put("cancelled", true)); return@presented
                            }
                            active = false; dragging = false
                            setCoverAlpha(if (dirtyAfterFinish) 0f else idleAlpha)
                            if (dirtyAfterFinish) { view?.clear(false); dirtyAfterFinish = false }
                            p.resolve()
                        }
                    }
                }
                "invalidate" -> {
                    captures.values.toList().forEach { it.resolve(JSObject().put("ready", false)) }
                    captures.clear(); captureHistory.clear()
                    dirtyAfterFinish = active
                    if (!active) setCoverAlpha(0f)
                    view?.clear(active)
                    p.resolve()
                }
                "dispose" -> { disposeExcept(p); p.resolve() }
                else -> p.reject("Unknown native paper command")
            }
        } catch (error: Exception) { failAll(error.message ?: "Native paper failed") }
        catch (error: OutOfMemoryError) { failAll("Not enough memory for native paper") }
    }

    private fun canPrepareAhead() = Build.VERSION.SDK_INT >= 33 &&
        (view as? NativePaperRuntimeView)?.canPrepareAhead == true

    private fun canStageIdle(args: NativePaperArgs) =
        args.allowActive && args.turnId == 0 && turnId == 0 && !active && !contactSinceStart &&
            current == destination && current != args.idleNeighbor && args.key != current &&
            args.key != args.idleNeighbor && args.idleReplace != args.idleNeighbor &&
            args.idleReplace != args.key && canProjectPage(args.columns, width, height)

    private fun canStageSpread(args: NativePaperArgs) =
        args.allowActive && canProjectPage(args.columns, width, height, flipping) && active && args.turnId == turnId &&
            trackNativeTouch && !cancelled && !contactSinceStart && !dirtyAfterFinish &&
            args.key != current && args.key != destination

    // Read 12 strips (24 KiB) from the existing CPU buffer, avoiding the
    // page chrome. A short single-column section can end above the first
    // horizontal strip. Cross the first and last few lines vertically too.
    private fun sampleSpread(bitmap: Bitmap): Int? {
        val w = bitmap.width
        val h = bitmap.height
        if (w < sampleRow.size * 2) return null
        var sample = 1
        forEachPaperStrip(w, h) { x, y, stripWidth, stripHeight ->
            bitmap.getPixels(sampleRow, 0, stripWidth, x, y, stripWidth, stripHeight)
            sample = 31 * sample + sampleRow.contentHashCode()
        }
        return sample
    }

    /** Capture the Activity pixels beneath the popup and upload a generation-checked page texture. */
    private fun capture(args: NativePaperArgs, p: Pending) {
        val allowWhileActive = {
            args.allowActive && !dragging && !cancelled &&
                args.key != current && args.key != destination
        }
        if (args.turnId == 0 && active && !allowWhileActive()) {
            p.resolve(JSObject().put("ready", false)); return
        }
        captures[args.requestId] = p
        val request = captureHistory.start(args.requestId, args.key)
        fun discard() {
            captures.remove(args.requestId, p)
            captureHistory.forget(request)
        }
        val valid = {
            p.live && owner == args.owner && generation == args.generation &&
                captureHistory.isLatest(request) &&
                when {
                    args.turnId != 0 -> canStageSpread(args)
                    args.idleNeighbor.isNotEmpty() -> canStageIdle(args)
                    else -> !active || allowWhileActive()
                }
        }
        presented(p) {
            if (!valid()) {
                discard()
                p.resolve(JSObject().put("ready", false)); return@presented
            }
            val location = IntArray(2); webView.getLocationInWindow(location)
            val (left, top, w, h) = region(args)
            val x = location[0] + left
            val y = location[1] + top
            val failOrSkip = { message: String ->
                discard()
                if (args.allowActive) {
                    if (p.live) p.resolve(JSObject().put("ready", false))
                } else {
                    failAll(message)
                }
            }
            // The WebView can resize between ensureRegion and the frame commit.
            if (w <= 0 || h <= 0) { failOrSkip("Empty native page region"); return@presented }
            val bitmap = try { acquireStagingBitmap(w, h) }
                catch (error: OutOfMemoryError) { failOrSkip("Not enough memory for native page bitmap"); return@presented }
            try {
                // Only a copy submitted under the settled sheet before the
                // next physical contact can be reused after interruption.
                if (args.allowActive && active && !finger && !contactSinceStart && animationPending == null &&
                    view?.usesRuntimeShader == true) {
                    request.copyTurn = turnId
                    request.copyDraw = webView.drawingTime
                }
                PixelCopy.request(activity.window, Rect(x, y, x + w, y + h), bitmap, { result ->
                    // Restoration can draw between the abort reply and this callback.
                    // Reject that race even when PixelCopy itself reports success.
                    val stale = request.copyTurn != null && (request.copyTurn != turnId ||
                        (contactSinceStart && !request.sameDraw(webView.drawingTime)))
                    if (!valid() || result != PixelCopy.SUCCESS || stale) {
                        releaseStagingBitmap(bitmap); discard()
                        if (result != PixelCopy.SUCCESS && p.live) {
                            if (args.allowActive) p.resolve(JSObject().put("ready", false))
                            else failAll("Native page PixelCopy failed: $result")
                        } else p.resolve(JSObject().put("ready", false))
                    } else {
                      if (canProjectPage(args.columns, w, h) && view?.usesRuntimeShader == true) {
                          request.spreadSample = sampleSpread(bitmap)
                          if ((args.turnId != 0 || args.idleNeighbor.isNotEmpty()) &&
                              !captureHistory.distinctSpread(request, current, args.idleNeighbor.ifEmpty { destination })) {
                              releaseStagingBitmap(bitmap)
                              failOrSkip("Unconfirmed page projection")
                              return@request
                          }
                      }
                      request.uploadStarted = true
                      val replace = if (args.idleNeighbor.isEmpty()) null else args.idleReplace
                      view?.upload(args.key, bitmap, valid, ::releaseStagingBitmap, replace) { accepted, keys, error ->
                        captures.remove(args.requestId, p)
                        if (!p.live) return@upload
                        if (accepted && error == null) captureHistory.rememberUpload(request)
                        else captureHistory.forget(request)
                        if (error != null) {
                            if (args.allowActive) p.resolve(JSObject().put("ready", false))
                            else failAll(error.message ?: "Native page upload failed")
                        } else p.resolve(
                            JSObject()
                                .put("ready", accepted)
                                .put("canPrepareAhead", accepted && request.spreadSample != null && canPrepareAhead())
                                .put("keys", JSArray().apply { keys.forEach { put(it) } })
                        )
                      } ?: run { releaseStagingBitmap(bitmap); discard(); p.resolve(JSObject().put("ready", false)) }
                    }
                }, main)
            } catch (error: Exception) { releaseStagingBitmap(bitmap); failOrSkip(error.message ?: "Invalid native capture region") }
        }
    }

    // The WebView remains the only owner of selection and navigation. Until
    // "start" arrives this is a reversible pose, never a committed scene.
    private val swipe = PaperSwipeIntent()
    private var previewDirection = 0

    // Only the first few motion samples benefit from immediate dispatch. The
    // MotionEvent overload would also unbatch the entire drag and its release.
    private var immediateInput = false
    private val inputTimeout = Runnable { resumeBatchedInput() }

    private fun resumeBatchedInput() {
        if (!immediateInput || Build.VERSION.SDK_INT < 30) return
        main.removeCallbacks(inputTimeout)
        webView.requestUnbufferedDispatch(InputDevice.SOURCE_CLASS_NONE)
        immediateInput = false
    }

    private val expirePreview = Runnable { dropPreview() }

    private fun dropPreview(keepVisible: Boolean = false) {
        resumeBatchedInput()
        swipe.cancel()
        if (previewDirection == 0) return
        main.removeCallbacks(expirePreview)
        previewDirection = 0
        if (!active && !keepVisible) setCoverAlpha(idleAlpha)
    }

    internal fun prime(message: WebMessageCompat) = prime { message.data?.let(::parsePaperPreview) }

    private inline fun prime(read: () -> NativePaperArgs?) {
        val surface = view ?: return
        if (!finger || active || animationPending != null || captures.isNotEmpty() ||
            !surface.usesRuntimeShader || surface.host.alpha != 0f || !surface.host.isAttachedToWindow) return
        val accepted = swipe.offer(SystemClock::uptimeMillis, read) { args ->
            if (args.owner != owner || args.generation != generation || args.turnId <= turnId) return@offer false
            val (x, y, w, h) = region(args)
            w == width && h == height && x == regionX && y == regionY &&
                downX >= x && downX < x + w && downY >= y && downY < y + h
        }
        if (!accepted) return
        val now = SystemClock.uptimeMillis()
        // Wake the GPU before the finger crosses the drag threshold. Only
        // the tiny offscreen tile can run here, never a visible idle frame.
        if (swipeWarmup.claim(now)) surface.prepareSwipe()
        previewMove(now)
    }

    private fun previewMove(time: Long) {
        val dx = lastX - downX
        val dy = lastY - downY
        if (previewDirection != 0) {
            view?.draw((dx * previewDirection / width).coerceIn(0f, 1f), 0.5f + dy / height)
            return
        }
        val scale = webView.resources.displayMetrics.density
        val sign = swipe.direction(time, dx / scale, dy / scale)
        if (immediateInput && (sign != 0 || abs(dy) >= 8f * scale)) resumeBatchedInput()
        if (sign == 0) return
        val args = swipe.offered ?: return
        val surface = view ?: return
        val ahead = (sign < 0) != args.rtl
        val target = if (ahead) args.next else args.previous
        if (target.isEmpty() || target == args.key) { dropPreview(); return }
        // Only RuntimeShader installs a scene synchronously. A missing page
        // falls through to ordinary capture without revealing the old scene.
        surface.setFlip(null)
        surface.scene(args.key, target, ahead, args.rtl, abs(dx) / width, 0.5f + dy / height, args.columns) { error ->
            if (error != null) { dropPreview(); return@scene }
            previewDirection = sign
            setCoverAlpha(1f)
            main.postDelayed(expirePreview, 80)
        }
    }

    fun isNativePaperDragging(): Boolean = active && dragging && trackNativeTouch

    /** Track the native finger without consuming the WebView touch sequence. */
    fun touch(event: MotionEvent) {
        if (Build.VERSION.SDK_INT >= 33 && (event.actionMasked == MotionEvent.ACTION_UP ||
            event.actionMasked == MotionEvent.ACTION_CANCEL || event.actionMasked == MotionEvent.ACTION_POINTER_DOWN)) {
            (view as? NativePaperRuntimeView)?.displayWake?.end()
        }
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                contactSinceStart = true
                liftNanos = 0L
                dropPreview()
                val scale = webView.resources.displayMetrics.density
                swipe.down(event.eventTime, event.rawX / scale, event.rawY / scale)
                val ready = !active && animationPending == null && captures.isEmpty() &&
                    view?.usesRuntimeShader == true && view?.host?.alpha == 0f &&
                    event.x >= regionX && event.x < regionX + width &&
                    event.y >= regionY && event.y < regionY + height
                val paper = view
                var displayWoke = false
                if (Build.VERSION.SDK_INT >= 33 && ready && paper is NativePaperRuntimeView && paper.hasSwipePair) {
                    displayWoke = paper.displayWake.begin(event.eventTime)
                    webView.requestUnbufferedDispatch(InputDevice.SOURCE_CLASS_POINTER)
                    immediateInput = true
                    main.postAtTime(inputTimeout, event.eventTime + 35L)
                }
                if (swipeWarmup.down(event.eventTime, ready, displayWoke)) paper?.prepareSwipe()
                downX = event.x; downY = event.y; lastX = event.x; lastY = event.y; finger = true
                if (animationPending != null) completeRequested = true
            }
            MotionEvent.ACTION_POINTER_DOWN -> {
                contactSinceStart = true
                swipeWarmup.cancel()
                dropPreview()
            }
            MotionEvent.ACTION_MOVE -> {
                lastX = event.x; lastY = event.y
                if (event.pointerCount > 1) { finger = false; dropPreview(); return }
                if (finger && !active && animationPending == null) {
                    if (swipeWarmup.move(event.eventTime, lastX - downX, lastY - downY)) view?.prepareSwipe()
                    previewMove(event.eventTime)
                }
                if (isNativePaperDragging() && finger && animationPending == null && updateFinger()) requestDraw()
            }
            MotionEvent.ACTION_UP -> {
                if (finger && !isNativePaperDragging())
                    swipeWarmup.lift(event.eventTime, event.x - downX, event.y - downY)
                liftNanos = if (isNativePaperDragging() && finger) event.eventTime * 1_000_000L else 0L
                dropPreview()
                lastX = event.x; lastY = event.y
                if (isNativePaperDragging() && finger && animationPending == null && updateFinger()) requestDraw()
                finger = false; dragging = false
            }
            MotionEvent.ACTION_CANCEL -> { swipeWarmup.cancel(); dropPreview(); finger = false; dragging = false }
        }
    }
    /** Translate the latest native finger position into the current sheet pose. */
    private fun updateFinger(): Boolean {
        val distance = if (forward != rtl) downX - lastX else lastX - downX
        val next = (distance / width).coerceIn(0f, 1f)
        val y = 0.5f + (lastY - downY) / height
        // A curl depends only on its pose. Flip also consumes timed samples.
        if (!flipping && next == progress && y == grabY) return false
        progress = next
        grabY = y
        if (flipping) dragFlip()
        return true
    }
    private fun seconds() = System.nanoTime() / 1e9
    /** Drag the flipped sheet. A backward one arrives past its fold, so it shows from the first move. */
    private fun dragFlip() {
        val x = if (forward) flipGrabX - progress
            else PageFlipModel.MIN_PRESSED_EDGE_X - (1 + PageFlipModel.MIN_PRESSED_EDGE_X) * progress
        flip.moveDrag(x, grabY.toDouble(), seconds())
    }
    /** Hand the sheet's current frame to the view, noting whether any of it is on the page. */
    private fun pushFlip() {
        flipVisible = flip.frame(flipFrame, !forward)
        view?.setFlip(flipFrame)
    }
    private val dragFrame = Choreographer.FrameCallback {
        drawScheduled = false
        if (active && animationPending == null) {
            if (flipping) pushFlip()
            view?.draw(progress, grabY)
        }
    }

    /** Coalesce finger-follow poses into one Choreographer update. */
    private fun requestDraw() {
        if (drawScheduled) return
        drawScheduled = true
        choreographer.postFrameCallback(dragFrame)
    }
    /** Drive both surfaces at display vsync. Only the terminal pose needs a presentation fence. */
    private fun animate(args: NativePaperArgs, p: Pending) {
        if (!active) { p.resolve(JSObject().put("cancelled", true)); return }
        if (animationPending != null) { p.reject("Native paper already settling"); return }
        dragging = false
        animationPending = p
        // Settle from the pose actually selected for rendering. A buffered JS
        // release can be far ahead of that pose and must not erase the leaf
        // before the first animation frame.
        animationTarget = if (args.commit && !cancelled) 1f else 0f
        val from = progress
        val span = abs(animationTarget - from)
        if (span < 0.001f) { completeAnimation(); return }
        val speed = abs(args.velocity) * webView.resources.displayMetrics.density
        val distance = span * width
        val normalMs = maxOf(85f, minOf(210f, if (abs(args.velocity) > 0.3f)
            distance / speed else 210f * span))
        val delayedSwipe = bufferedRelease && !finger && !contactSinceStart
        val duration = if ((trackNativeTouch || delayedSwipe) && view?.usesRuntimeShader == true &&
            animationTarget == 1f && args.velocity > 0.3f && width > 0) {
            val landscapeHz = if (width > height) webView.display?.refreshRate ?: 0f else 0f
            if (delayedSwipe && landscapeHz >= 90f) swipeWarmup.confirmBuffered(forward != rtl)
            swipeWarmup.duration(normalMs, span, speed * 1000f / width, landscapeHz, delayedSwipe)
        } else normalMs
        // Cubic Hermite with zero final speed. Limit the initial slope to
        // keep the curve monotone. Slope 3 gives taps a cubic ease-out.
        val slope = if (speed == 0f) 3f else (speed * duration / distance).coerceIn(0f, 3f)
        val released = liftNanos
        var last = 0L
        var elapsed = 0f
        val callback = object : Choreographer.FrameCallback {
            override fun doFrame(now: Long) {
                if (animationPending !== p || !p.live) return
                // Don't spend the entire turn before a blocked GL worker even starts.
                // Once started, queued draws simply coalesce to the latest pose.
                if (last == 0L) {
                    elapsed = paperReleaseElapsed(released, now, normalMs, duration)
                } else if (elapsed > 0f || view?.drawQueued != true) {
                    elapsed += ((now - last) / 1_000_000f).coerceIn(0f, 34f)
                }
                last = now
                // A following gesture accelerates the tail, but cannot erase
                // a scene before its first curved frame.
                val settleDuration = if (completeRequested) minOf(duration, 100f) else duration
                val t = (elapsed / settleDuration).coerceAtMost(1f)
                val tail = 1f - t
                val eased = t * (t * (3f - 2f * t) + slope * tail * tail)
                progress = from + (animationTarget - from) * eased.coerceIn(0f, 1f)
                if (t >= 1f) completeAnimation()
                else { view?.draw(progress, grabY); choreographer.postFrameCallback(this) }
            }
        }
        animation = callback; choreographer.postFrameCallback(callback)
    }
    /** Settle the released flipped sheet, stepping its physics on every vsync. */
    private fun animateFlip(args: NativePaperArgs, p: Pending) {
        if (!active) { p.resolve(JSObject().put("cancelled", true)); return }
        if (animationPending != null) { p.reject("Native paper already settling"); return }
        dragging = false
        animationPending = p
        val commit = args.commit && !cancelled
        animationTarget = if (commit) 1f else 0f
        flip.release(commit, seconds())
        pushFlip()
        // A turned page leaves over the spine, and a cancelled backward sheet
        // returns there: stop once nothing of it is left on the page. A
        // backward sheet arrives from there: skip the poses before it shows.
        val endsOffPage = commit == forward
        var moving = true
        var skipped = 0
        while (!endsOffPage && !flipVisible && moving && skipped++ < 240) { moving = flip.advance(1 / 120.0); pushFlip() }
        var last = 0L
        val callback = object : Choreographer.FrameCallback {
            override fun doFrame(now: Long) {
                if (animationPending !== p || !p.live) return
                if (last != 0L) {
                    val dt = (now - last) / 1e9
                    // A following gesture hurries the tail rather than cutting it.
                    moving = flip.advance(if (completeRequested) dt * 2 else dt)
                    pushFlip()
                }
                last = now
                if (moving && (flipVisible || !endsOffPage)) { view?.draw(progress, grabY); choreographer.postFrameCallback(this) }
                else completeAnimation()
            }
        }
        animation = callback; choreographer.postFrameCallback(callback)
    }
    /** Present the terminal pose before acknowledging settlement. */
    private fun completeAnimation() {
        val p = animationPending ?: return
        animation?.let { choreographer.removeFrameCallback(it) }; animation = null
        progress = animationTarget
        if (flipping) {
            // Lay the sheet flat: on the page for a turned-back or cancelled
            // forward sheet, off it otherwise.
            flip.reset()
            flipVisible = flip.frame(flipFrame, (animationTarget == 1f) == forward)
            view?.setFlip(flipFrame)
        }
        fun finish() {
            if (!p.live || animationPending !== p) return
            animationPending = null
            p.resolve(JSObject().put("cancelled", cancelled))
        }
        val surface = view ?: return
        surface.discardPresentation()
        surface.drawPresented(progress, grabY) { error ->
            if (error != null) failAll(error.message ?: "Native final frame failed")
            else if (surface.usesRuntimeShader) finish()
            else webView.postOnAnimation { finish() }
        }
    }
    /** Release the scene and settle outstanding requests except the caller being disposed. */
    private fun disposeExcept(keep: Pending?) {
        receipt = null
        swipeWarmup.cancel()
        dropPreview()
        main.removeCallbacks(coverWatchdog)
        disposeStagingBitmaps()
        animation?.let { choreographer.removeFrameCallback(it) }; animation = null
        animationPending = null; active = false; dragging = false
        pending.toList().filter { it !== keep }.forEach { it.resolve(JSObject().put("ready", false).put("cancelled", true)) }
        captures.clear()
        popup?.dismiss(); popup = null; view?.onFailure = null; view?.dispose(); view = null
        captureHistory.clear(); owner = 0
    }
    /** Release the scene and all outstanding native commands. */
    fun dispose() = disposeExcept(null)
}
