package com.readest.native_bridge

import android.app.Activity
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Rect
import android.graphics.drawable.ColorDrawable
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.Choreographer
import android.view.Gravity
import android.view.MotionEvent
import android.view.PixelCopy
import android.view.WindowManager
import android.webkit.WebView
import android.widget.PopupWindow
import androidx.annotation.ChecksSdkIntAtLeast
import app.tauri.annotation.InvokeArg
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import java.util.concurrent.ConcurrentHashMap
import kotlin.math.abs
import kotlin.math.roundToInt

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
    var x = 0f; var y = 0f; var width = 0f; var height = 0f
    var forward = true; var rtl = false
    var progress = 0f; var grabY = 0.5f
    var commit = false; var velocity = 0f
    var columns = 1
    var flip = false
    var allowActive = false
    var keepCover = false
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

/** Lossless native pages -> resident GL textures -> native touch/vsync.
 * Only commands, page identities and completion acknowledgements cross IPC. */
internal class NativePaperTurn(private val activity: Activity, private val webView: WebView) {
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
    private var turnId = 0
    private var bufferedRelease = false
    private var dirtyAfterFinish = false
    @Volatile private var current = ""
    @Volatile private var destination = ""
    private var forward = true
    private var rtl = false
    private var progress = 0f
    private var grabY = 0.5f
    private var width = 1
    private var height = 1
    private val stagingBitmaps = ArrayDeque<Bitmap>(2)
    private var disposed = false
    private var finger = false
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
    private var regionX = 0
    private val pending = LinkedHashSet<Pending>()
    private val captures = ConcurrentHashMap<Int, Pending>()
    private val captureHistory = PaperCaptureHistory()
    private val abortedRequests = LinkedHashSet<String>()

    private val coverWatchdog = object : Runnable {
        override fun run() {
            if (!coverWatchdogReady(active, animationPending != null, dragging, captures.isNotEmpty())) {
                main.postDelayed(this, 1200)
                return
            }
            Log.w("NativePaperTurn", "Releasing idle cover for turn $turnId")
            setCoverAlpha(0.004f)
        }
    }

    private fun setCoverAlpha(alpha: Float) {
        main.removeCallbacks(coverWatchdog)
        val host = view?.host ?: return
        host.alpha = alpha
        if (alpha > 0.004f) main.postDelayed(coverWatchdog, 1200)
    }

    private fun lowerIdleCover(sameIdleTurn: Boolean = false) {
        if (canLowerCover(active, animationPending != null, sameIdleTurn)) setCoverAlpha(0.004f)
    }

    private fun acquireStagingBitmap(w: Int, h: Int): Bitmap {
        synchronized(stagingBitmaps) {
            while (stagingBitmaps.isNotEmpty()) {
                val bitmap = stagingBitmaps.removeLast()
                if (!bitmap.isRecycled && bitmap.isMutable && bitmap.config == Bitmap.Config.ARGB_8888 &&
                    bitmap.width == w && bitmap.height == h) return bitmap.apply { setHasAlpha(false) }
                bitmap.recycle()
            }
        }
        return Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888).apply { setHasAlpha(false) }
    }

    // Uploads release on a worker. Only buffers no longer referenced by a page can return.
    private fun releaseStagingBitmap(bitmap: Bitmap) {
        synchronized(stagingBitmaps) {
            if (bitmap.isRecycled) return
            if (!disposed && stagingBitmaps.size < 2 && bitmap.isMutable &&
                bitmap.config == Bitmap.Config.ARGB_8888 && bitmap.width == width && bitmap.height == height) {
                stagingBitmaps.addLast(bitmap)
            } else bitmap.recycle()
        }
    }

    private fun disposeStagingBitmaps() = synchronized(stagingBitmaps) {
        disposed = true
        while (stagingBitmaps.isNotEmpty()) stagingBitmaps.removeLast().recycle()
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
        val screen = IntArray(2); webView.getLocationOnScreen(screen)
        val left = screen[0] + x
        val top = screen[1] + y
        if (view == null) {
            val canvas = createSurface().apply {
                host.alpha = 0.004f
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
                if (Build.VERSION.SDK_INT >= 29) setIsLaidOutInScreen(true)
                showAtLocation(webView, Gravity.TOP or Gravity.LEFT, left, top)
            }
        } else popup?.update(left, top, w, h)
        synchronized(stagingBitmaps) {
            width = w; height = h; disposed = false
        }
        regionX = x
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
        val p = Pending(complete)
        try {
            // IPC calls may reach Android out of order, including before this
            // reader has created its first surface. Retain owner-scoped aborts.
            if (args.op == "abortCapture") {
                abortedRequests.add("${args.owner}:${args.requestId}")
                while (abortedRequests.size > 64) abortedRequests.remove(abortedRequests.first())
                if (args.owner != owner) { p.resolve(); return }
            }
            if (args.op == "capture") {
                // Reject obsolete work before changing the cover or scheduling a
                // WebView redraw. Generations are local to a single reader.
                if (abortedRequests.remove("${args.owner}:${args.requestId}") ||
                    (args.owner == owner && args.generation < generation)) {
                    p.resolve(JSObject().put("ready", false)); return
                }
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
            generation = maxOf(generation, args.generation)
            when (args.op) {
                "abortCapture" -> {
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
                            if (trackNativeTouch && finger) { updateFinger(); requestDraw() }
                        }
                        // PixelCopy and WebView redraws share HWUI's RenderThread with RuntimeShader.
                        p.resolve(JSObject().put("touchTracked", !cancelled && trackNativeTouch)
                            .put("canPipelineCapture", false)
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
                            setCoverAlpha(if (dirtyAfterFinish) 0f else 0.004f)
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

    /** Capture the Activity pixels beneath the popup and upload a generation-checked page texture. */
    private fun capture(args: NativePaperArgs, p: Pending) {
        val allowWhileActive = {
            args.allowActive && !dragging && !cancelled &&
                args.key != current && args.key != destination
        }
        if (active && !allowWhileActive()) {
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
                (!active || allowWhileActive())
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
                PixelCopy.request(activity.window, Rect(x, y, x + w, y + h), bitmap, { result ->
                    if (!valid() || result != PixelCopy.SUCCESS) {
                        releaseStagingBitmap(bitmap); discard()
                        if (result != PixelCopy.SUCCESS && p.live) {
                            if (args.allowActive) p.resolve(JSObject().put("ready", false))
                            else failAll("Native page PixelCopy failed: $result")
                        } else p.resolve(JSObject().put("ready", false))
                    } else {
                      request.uploadStarted = true
                      view?.upload(args.key, bitmap, valid, ::releaseStagingBitmap) { accepted, keys, error ->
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
                                .put("keys", JSArray().apply { keys.forEach { put(it) } })
                        )
                      } ?: run { releaseStagingBitmap(bitmap); discard(); p.resolve(JSObject().put("ready", false)) }
                    }
                }, main)
            } catch (error: Exception) { releaseStagingBitmap(bitmap); failOrSkip(error.message ?: "Invalid native capture region") }
        }
    }

    fun isNativePaperDragging(): Boolean = active && dragging && trackNativeTouch

    /** Track the native finger without consuming the WebView touch sequence. */
    fun touch(event: MotionEvent) {
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                downX = event.x; downY = event.y; lastX = event.x; lastY = event.y; finger = true
                if (animationPending != null) completeRequested = true
            }
            MotionEvent.ACTION_MOVE -> {
                lastX = event.x; lastY = event.y
                if (event.pointerCount > 1) { finger = false; return }
                if (isNativePaperDragging() && animationPending == null) { updateFinger(); requestDraw() }
            }
            MotionEvent.ACTION_UP -> {
                lastX = event.x; lastY = event.y
                if (isNativePaperDragging() && animationPending == null && finger) { updateFinger(); requestDraw() }
                finger = false; dragging = false
            }
            MotionEvent.ACTION_CANCEL -> { finger = false; dragging = false }
        }
    }
    /** Translate the latest native finger position into the current sheet pose. */
    private fun updateFinger() {
        val distance = if (forward != rtl) downX - lastX else lastX - downX
        progress = (distance / width).coerceIn(0f, 1f)
        grabY = 0.5f + (lastY - downY) / height
        if (flipping) dragFlip()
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
    /** Coalesce finger-follow poses into one Choreographer update. */
    private fun requestDraw() {
        if (drawScheduled) return
        drawScheduled = true
        choreographer.postFrameCallback {
            drawScheduled = false
            if (active && animationPending == null) { if (flipping) pushFlip(); view?.draw(progress, grabY) }
        }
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
        val duration = maxOf(85f, minOf(210f, if (abs(args.velocity) > 0.3f)
            distance / speed else 210f * span))
        // Cubic Hermite with zero final speed. Limit the initial slope to
        // keep the curve monotone. Slope 3 gives taps a cubic ease-out.
        val slope = if (speed == 0f) 3f else (speed * duration / distance).coerceIn(0f, 3f)
        var last = 0L
        var elapsed = 0f
        val callback = object : Choreographer.FrameCallback {
            override fun doFrame(now: Long) {
                if (animationPending !== p || !p.live) return
                // Don't spend the entire turn before a blocked GL worker even starts.
                // Once started, queued draws simply coalesce to the latest pose.
                if (last != 0L && (elapsed > 0f || view?.drawQueued != true)) {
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
