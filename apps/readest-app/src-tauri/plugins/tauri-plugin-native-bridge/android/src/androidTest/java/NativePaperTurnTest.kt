package com.readest.native_bridge

import android.app.Activity
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.HardwareRenderer
import android.graphics.PixelFormat
import android.graphics.Rect
import android.graphics.RenderNode
import android.hardware.HardwareBuffer
import android.media.ImageReader
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.MotionEvent
import android.view.PixelCopy
import android.view.WindowManager
import android.view.Gravity
import android.widget.PopupWindow
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import app.tauri.plugin.JSObject
import org.junit.Assert.*
import org.junit.Assume.assumeFalse
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

/** The surface's last frame, like TextureView.getBitmap: the cover's alpha is not applied. */
internal fun paperFrame(surface: PaperSurface): Bitmap? {
    if (surface is NativePaperView) return surface.bitmap
    val view = surface.host
    if (view.width == 0 || view.height == 0) return null
    val reader = ImageReader.newInstance(view.width, view.height, PixelFormat.RGBA_8888, 1,
        HardwareBuffer.USAGE_GPU_COLOR_OUTPUT or HardwareBuffer.USAGE_GPU_SAMPLED_IMAGE)
    val renderer = HardwareRenderer()
    try {
        val root = RenderNode("frame").apply { setPosition(0, 0, view.width, view.height) }
        val canvas = root.beginRecording(); view.draw(canvas); root.endRecording()
        renderer.setSurface(reader.surface); renderer.setContentRoot(root)
        renderer.createRenderRequest().setWaitForPresent(true).syncAndDraw()
        return reader.acquireNextImage()?.use { image ->
            image.hardwareBuffer?.use { Bitmap.wrapHardwareBuffer(it, null)?.copy(Bitmap.Config.ARGB_8888, false) }
        }
    } finally { renderer.destroy(); reader.close() }
}

/** The controller on the GL surface; [NativePaperTurnRuntimeShaderTest] runs the same tests on RuntimeShader. */
@RunWith(AndroidJUnit4::class)
open class NativePaperTurnTest {
    protected open val runtimeShader = false
    protected val instrumentation get() = InstrumentationRegistry.getInstrumentation()
    protected val w = 360
    protected val h = 640

    internal inner class Harness : AutoCloseable {
        val activity = instrumentation.startActivitySync(Intent(instrumentation.targetContext,
            ClipUrlTestActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        lateinit var web: WebView
        lateinit var paper: NativePaperTurn
        var holdPresentation = false
        val heldPresentations = ArrayList<() -> Unit>()
        var request = 0
        init {
            val loaded = CountDownLatch(1)
            instrumentation.runOnMainSync {
                web = object : WebView(activity) {
                    override fun postVisualStateCallback(requestId: Long, callback: VisualStateCallback) {
                        if (holdPresentation) heldPresentations.add {
                            super.postVisualStateCallback(requestId, callback)
                        } else super.postVisualStateCallback(requestId, callback)
                    }
                }
                web.settings.javaScriptEnabled = true
                web.webViewClient = object : WebViewClient() {
                    override fun onPageFinished(view: WebView, url: String) { loaded.countDown() }
                }
                val root = FrameLayout(activity)
                root.addView(web, FrameLayout.LayoutParams(w, h)); activity.setContentView(root)
                paper = NativePaperTurn(activity, web)
                if (!runtimeShader) NativePaperTurn::class.java.getDeclaredField("runtimeUnavailable")
                    .apply { isAccessible = true }.setBoolean(paper, true)
                web.setOnTouchListener { _, event -> paper.touch(event); false }
                web.loadDataWithBaseURL("https://readest-native.invalid/", """
                    <meta name="viewport" content="width=device-width,initial-scale=1">
                    <style>html,body{margin:0;height:100%;background:rgb(255,0,0)}</style>
                    <body></body>
                """, "text/html", "UTF-8", null)
            }
            assertTrue("WebView fixture loaded", loaded.await(10, TimeUnit.SECONDS))
        }
        fun args(op: String, configure: NativePaperArgs.() -> Unit = {}) = NativePaperArgs().apply {
            this.op = op; owner = 1; generation = 0
            val density = activity.resources.displayMetrics.density
            width = w / density; height = h / density
            configure()
        }
        fun command(op: String, configure: NativePaperArgs.() -> Unit = {}): JSObject {
            val done = CountDownLatch(1)
            val result = AtomicReference<JSObject>()
            val error = AtomicReference<String>()
            instrumentation.runOnMainSync {
                paper.command(args(op, configure)) { value, message ->
                    result.set(value); error.set(message); done.countDown()
                }
            }
            assertTrue("Native $op completed", done.await(6, TimeUnit.SECONDS))
            assertNull("Native $op: ${error.get()}", error.get())
            return result.get()
        }
        fun capture(key: String, columns: Int = 1): JSObject =
            command("capture") { this.key = key; requestId = ++request; this.columns = columns }.also {
                assertEquals("Surface for a $columns-column capture", runtimeShader, nativeView().usesRuntimeShader)
            }
        fun color(color: String) {
            val done = CountDownLatch(1)
            instrumentation.runOnMainSync {
                web.evaluateJavascript("document.documentElement.style.background='$color';document.body.style.background='$color'") { done.countDown() }
            }
            assertTrue(done.await(3, TimeUnit.SECONDS))
        }
        fun nativeView(): PaperSurface {
            val field = NativePaperTurn::class.java.getDeclaredField("view").apply { isAccessible = true }
            return field.get(paper) as PaperSurface
        }
        fun glView() = nativeView() as NativePaperView
        fun nativePixel(x: Int = w / 2, y: Int = h / 2): Int {
            var pixel = 0
            instrumentation.runOnMainSync {
                val image = paperFrame(nativeView())
                assertNotNull("Native texture frame available", image)
                pixel = image!!.getPixel(x, y); image.recycle()
            }
            return pixel
        }
        fun awaitNativeColor(expected: Int, x: Int = w / 2, y: Int = h / 2) {
            val deadline = SystemClock.uptimeMillis() + 2000
            var pixel = 0
            while (SystemClock.uptimeMillis() < deadline) {
                pixel = nativePixel(x, y)
                if (absColor(pixel, expected) <= 3) return
                Thread.sleep(16)
            }
            assertEquals("Native frame at $x,$y", expected, pixel)
        }
        fun activityPixel(): Int {
            val done = CountDownLatch(1)
            val image = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
            var status = -1
            instrumentation.runOnMainSync {
                val position = IntArray(2); web.getLocationInWindow(position)
                PixelCopy.request(activity.window, Rect(position[0], position[1], position[0] + w, position[1] + h),
                    image, { status = it; done.countDown() }, Handler(Looper.getMainLooper()))
            }
            assertTrue(done.await(3, TimeUnit.SECONDS)); assertEquals(PixelCopy.SUCCESS, status)
            val pixel = image.getPixel(w / 2, h / 2); image.recycle(); return pixel
        }
        fun touch(action: Int, x: Float) {
            instrumentation.runOnMainSync {
                val now = SystemClock.uptimeMillis()
                val event = MotionEvent.obtain(now, now, action, x, h / 2f, 0)
                web.dispatchTouchEvent(event); event.recycle()
            }
        }
        override fun close() {
            instrumentation.runOnMainSync { paper.dispose(); web.destroy(); activity.finish() }
        }
    }

    protected fun absColor(a: Int, b: Int) = maxOf(kotlin.math.abs(Color.red(a) - Color.red(b)),
        kotlin.math.abs(Color.green(a) - Color.green(b)), kotlin.math.abs(Color.blue(a) - Color.blue(b)))

    @Test fun reusesOnlyIdlePixelsAcrossRotation() {
        Harness().use { f ->
            val field = NativePaperTurn::class.java.getDeclaredField("stagingBitmaps").apply { isAccessible = true }
            val pool = field.get(f.paper) as Collection<*>
            val density = f.activity.resources.displayMetrics.density
            fun capture(name: String, cols: Int, rows: Int) {
                val result = f.command("capture") {
                    // With edge-to-edge windows the activity bar covers the top of the fixture.
                    key = name; requestId = ++f.request; y = (h - rows) / density
                    width = cols / density; height = rows / density
                }
                assertTrue(result.getBoolean("ready"))
            }
            capture("portrait", 180, 320)
            val first = pool.singleOrNull() as Bitmap?
            f.color("lime")
            capture("landscape", 320, 180)
            // A failed hardware copy leaves ownership with the captured page.
            if (first != null && pool.isNotEmpty()) assertSame(first, pool.single())
            f.command("cover") { key = "landscape" }
            f.awaitNativeColor(Color.GREEN, 20, 20)
            f.awaitNativeColor(Color.GREEN, 299, 159)
        }
    }

    @Test fun aStationaryFingerDoesNotScheduleAnotherCurlFrame() {
        Harness().use { f ->
            f.capture("red")
            f.color("lime"); f.capture("green")
            f.touch(MotionEvent.ACTION_DOWN, w - 5f)
            f.command("start") { key = "red"; destination = "green" }
            f.touch(MotionEvent.ACTION_MOVE, w * 0.4f)
            f.awaitNativeColor(Color.GREEN, w - 5, h / 2)
            val queued = NativePaperTurn::class.java.getDeclaredField("drawScheduled").apply { isAccessible = true }
            instrumentation.runOnMainSync {
                fun move(x: Float) {
                    val now = SystemClock.uptimeMillis()
                    val e = MotionEvent.obtain(now, now, MotionEvent.ACTION_MOVE, x, h / 2f, 0)
                    f.paper.touch(e); e.recycle()
                }
                move(w * 0.4f)
                assertFalse("Same curl pose", queued.getBoolean(f.paper))
                move(w * 0.3f)
                assertTrue("New curl pose", queued.getBoolean(f.paper))
            }
            f.touch(MotionEvent.ACTION_UP, w * 0.3f)
            f.command("animate") { commit = true }
            f.command("finish")
        }
    }

    @Test fun reusesCapturePixelsAndBoundsTheResidentBank() {
        Harness().use { f ->
            val field = NativePaperTurn::class.java.getDeclaredField("stagingBitmaps").apply { isAccessible = true }
            val pool = field.get(f.paper) as Collection<*>
            f.capture("0")
            val first = pool.singleOrNull() as Bitmap?
            // A hardware copy may fail, in which case the runtime page owns the original.
            if (!runtimeShader) assertNotNull(first)
            f.color("lime")
            val second = f.capture("1")
            if (first != null && pool.isNotEmpty()) assertSame(first, pool.single())
            assertTrue(second.getBoolean("ready"))
            f.command("cover") { key = "0" }
            f.awaitNativeColor(Color.RED)
            val am = f.activity.getSystemService(Activity.ACTIVITY_SERVICE) as android.app.ActivityManager
            val limit = if (am.isLowRamDevice) 3 else 5
            for (i in 2 until limit) f.capture(i.toString())
            val keys = f.capture(limit.toString()).getJSONArray("keys")
            assertEquals(listOf("0") + (2..limit).map { it.toString() }, (0 until keys.length()).map { keys.getString(it) })
            val retained = pool.toList().filterIsInstance<Bitmap>()
            f.command("dispose")
            assertTrue(pool.isEmpty())
            assertTrue(retained.all { it.isRecycled })
        }
    }

    @Test fun spreadTurnsItsOuterColumnOntoTheFacingPage() {
        Harness().use { f ->
            f.color("linear-gradient(90deg,rgb(255,0,0) 50%,rgb(0,255,0) 50%)"); f.capture("current", columns = 2)
            f.command("cover") { key = "current" }
            f.color("linear-gradient(90deg,rgb(0,0,255) 50%,rgb(255,255,0) 50%)"); f.capture("next", columns = 2)
            val started = f.command("start") { key = "current"; destination = "next"; progress = 0.6f; columns = 2; flip = true }
            assertFalse(started.getBoolean("canPipelineCapture"))
            assertEquals(runtimeShader, started.getBoolean("deferNavigation"))
            // Mid-turn, the inner column is still the current spread's page.
            f.awaitNativeColor(Color.RED, 4, h / 2)
            f.command("animate") { commit = true }
            // The landed leaf shows the next spread's facing page on its back.
            f.awaitNativeColor(Color.BLUE, w / 8, h / 2)
            f.awaitNativeColor(Color.YELLOW, w * 7 / 8, h / 2)
            f.command("finish")
        }
    }

    @Test fun cancellingBeforeSettlementHidesTheNativeSheetAndAllowsTheNextTurn() {
        Harness().use { f ->
            f.capture("red"); f.command("cover") { key = "red" }
            f.color("lime"); f.capture("green")
            f.command("start") { key = "red"; destination = "green"; progress = 0.3f }
            instrumentation.runOnMainSync { assertEquals(1f, f.nativeView().host.alpha, 0f) }
            f.command("cancel")
            instrumentation.runOnMainSync {
                assertEquals("A cancelled drag must not leave a stale native cover", 0f, f.nativeView().host.alpha, 0f)
            }
            f.command("finish")
            f.command("start") { key = "green"; destination = "red"; forward = false; turnId = 1 }
            f.command("animate") { commit = true; turnId = 1 }
            f.awaitNativeColor(Color.RED)
            f.color("red"); f.command("finish") { turnId = 1 }
        }
    }

    @Test fun aCancelBeforeTheSceneIsReadyKeepsTheCoverHidden() {
        assumeFalse("RuntimeShader prepares its scene before start returns", runtimeShader)
        Harness().use { f ->
            f.capture("red"); f.command("cover") { key = "red" }
            f.color("lime"); f.capture("green")
            // The scene is prepared on the GL thread, so the cancel reaches
            // the main thread before the start callback does.
            val started = CountDownLatch(1)
            var alpha = -1f
            instrumentation.runOnMainSync {
                f.paper.command(f.args("start") { key = "red"; destination = "green"; progress = 0.3f }) { _, _ ->
                    alpha = f.nativeView().host.alpha; started.countDown()
                }
                f.paper.command(f.args("cancel")) { _, _ -> }
            }
            assertTrue(started.await(6, TimeUnit.SECONDS))
            assertEquals("A cancelled scene must not restore its cover", 0f, alpha, 0f)
            f.command("finish")
            instrumentation.runOnMainSync { assertNotEquals(1f, f.nativeView().host.alpha) }
        }
    }

    @Test fun anotherReadersCaptureDoesNotDestroyTheActiveOwnersPendingFinish() {
        Harness().use { f ->
            f.capture("red"); f.command("cover") { key = "red" }
            f.color("lime"); f.capture("green")
            f.command("start") { key = "red"; destination = "green" }
            f.command("animate") { commit = true }
            f.awaitNativeColor(Color.GREEN)
            val canvas = f.nativeView()
            val finished = CountDownLatch(1)
            val finishError = AtomicReference<String>()
            instrumentation.runOnMainSync {
                f.holdPresentation = true
                f.paper.command(f.args("finish")) { _, error ->
                    finishError.set(error); finished.countDown()
                }
            }
            val other = f.command("capture") { owner = 2; key = "other"; requestId = 99 }
            assertFalse("Reject only the competing capture", other.optBoolean("ready", true))
            assertEquals("Keep the current owner's pending finish", 1L, finished.count)
            assertSame("Keep the current owner's GPU scene", canvas, f.nativeView())
            f.awaitNativeColor(Color.GREEN)
            f.color("lime")
            instrumentation.runOnMainSync {
                f.holdPresentation = false
                f.heldPresentations.toList().forEach { it() }; f.heldPresentations.clear()
            }
            assertTrue(finished.await(6, TimeUnit.SECONDS))
            assertNull(finishError.get())
            f.command("start") { key = "green"; destination = "red"; forward = false }
            f.command("animate") { commit = true }
            f.awaitNativeColor(Color.RED)
            f.color("red"); f.command("finish")
        }
    }

    @Test fun keepsTheRestoredPageCoveredUntilItsWebViewFrameIsReady() {
        Harness().use { f ->
            f.capture("current")
            f.command("cover") { key = "current" }
            f.awaitNativeColor(Color.RED)
            // Neighbour preparation changes the live WebView under the cover.
            f.color("lime"); f.capture("neighbour")
            assertEquals(Color.GREEN, f.activityPixel())
            val idle = CountDownLatch(1)
            instrumentation.runOnMainSync {
                f.holdPresentation = true
                f.paper.command(f.args("idle")) { _, _ -> idle.countDown() }
                assertEquals("Do not expose the previous preview before restoration is painted",
                    1f, f.nativeView().host.alpha, 0f)
                assertEquals("Idle must wait for the restored WebView frame", 1L, idle.count)
            }
            f.color("red")
            instrumentation.runOnMainSync {
                f.holdPresentation = false
                f.heldPresentations.toList().forEach { it() }
                f.heldPresentations.clear()
            }
            assertTrue(idle.await(6, TimeUnit.SECONDS))
            assertEquals(Color.RED, f.activityPixel())
        }
    }

    @Test fun preservesSinglePixelDetailAtFullPhoneResolution() {
        Harness().use { f ->
            val rows = 2339
            lateinit var canvas: PaperSurface
            lateinit var window: PopupWindow
            val rendered = CountDownLatch(1)
            val error = AtomicReference<Exception>()
            instrumentation.runOnMainSync {
                canvas = if (runtimeShader) NativePaperRuntimeView(f.activity) else NativePaperView(f.activity)
                window = PopupWindow(canvas.host, w, rows, false).apply {
                    isClippingEnabled = false
                    showAtLocation(f.web, Gravity.TOP or Gravity.LEFT, 0, 0)
                }
                val image = Bitmap.createBitmap(w, rows, Bitmap.Config.ARGB_8888)
                val pixels = IntArray(w * rows) { if ((it / w) % 2 == 0) Color.BLACK else Color.WHITE }
                image.setPixels(pixels, 0, w, 0, 0, w, rows)
                canvas.upload("detail", image, { true }) { accepted, _, uploadError ->
                    if (!accepted || uploadError != null) { error.set(uploadError ?: Exception("Upload rejected")); rendered.countDown() }
                    else canvas.scene("detail", "detail", true, false, 0f, 0.5f, 1) {
                        error.set(it); rendered.countDown()
                    }
                }
            }
            try {
                assertTrue(rendered.await(6, TimeUnit.SECONDS)); assertNull(error.get())
                instrumentation.waitForIdleSync()
                instrumentation.runOnMainSync {
                    val image = paperFrame(canvas)!!
                    try {
                        assertEquals(rows, image.height)
                        for (y in 32 until rows - 32) {
                            val expected = if (y % 2 == 0) Color.BLACK else Color.WHITE
                            val actual = image.getPixel(w / 2, y)
                            assertTrue("Unblurred native row $y expected ${Integer.toHexString(expected)} actual ${Integer.toHexString(actual)}", absColor(expected, actual) <= 3)
                        }
                    } finally { image.recycle() }
                }
            } finally {
                instrumentation.runOnMainSync { window.dismiss(); canvas.dispose() }
            }
        }
    }

    @Test fun capturesThePageUnderTheNativeCoverWithoutReturningImageBytes() {
        Harness().use { f ->
            val metadata = f.capture("one")
            assertEquals("Source WebView pixels", Color.RED, f.activityPixel())
            assertTrue(metadata.getBoolean("ready")); assertFalse(metadata.has("data"))
            assertTrue(metadata.toString().length < 256)
            f.command("cover") { key = "one" }
            f.awaitNativeColor(Color.RED)
            f.color("rgb(0,255,0)")
            f.capture("two")
            f.awaitNativeColor(Color.RED) // Native cover did not capture itself.
            assertEquals(Color.GREEN, f.activityPixel())
            f.command("start") { key = "one"; destination = "two" }
            f.command("animate") { commit = true }
            f.awaitNativeColor(Color.GREEN)
            f.command("finish")
            assertEquals(Color.GREEN, f.activityPixel())
        }
    }

    @Test fun anchorsNewAndReusedCoversToTheWebViewInItsOwnWindow() {
        Harness().use { f ->
            for (offset in listOf(12, 31)) {
                instrumentation.runOnMainSync {
                    f.web.translationX = offset.toFloat()
                    f.web.translationY = (offset * 2).toFloat()
                }
                f.capture("offset-$offset")
                instrumentation.waitForIdleSync()
                instrumentation.runOnMainSync {
                    val host = f.nativeView().host
                    val attrs = host.rootView.layoutParams as WindowManager.LayoutParams
                    val position = IntArray(2)
                    f.web.getLocationInWindow(position)
                    assertEquals(0, attrs.flags and WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN)
                    assertEquals(position[0], attrs.x)
                    assertEquals(position[1], attrs.y)
                    val actual = IntArray(2)
                    f.web.getLocationOnScreen(position)
                    host.getLocationOnScreen(actual)
                    assertArrayEquals("Cover must match the captured pixels", position, actual)
                }
            }
        }
    }

    @Test fun keepsTheNativeCoverBelowTheKeyboard() {
        Harness().use { f ->
            f.capture("one")
            var attrs: WindowManager.LayoutParams? = null
            instrumentation.runOnMainSync { attrs = f.nativeView().host.rootView.layoutParams as WindowManager.LayoutParams }
            // Without ALT_FOCUSABLE_IM a not-focusable window sits above the IME, and
            // Android drops keyboard touches that pass through another app's window.
            assertEquals("Cover is Z-ordered below the keyboard", WindowManager.LayoutParams.FLAG_ALT_FOCUSABLE_IM,
                attrs!!.flags and WindowManager.LayoutParams.FLAG_ALT_FOCUSABLE_IM)
            assertEquals("Keyboard does not move the cover", WindowManager.LayoutParams.SOFT_INPUT_ADJUST_NOTHING,
                attrs!!.softInputMode and WindowManager.LayoutParams.SOFT_INPUT_MASK_ADJUST)
        }
    }

    @Test fun freezesTheLandedSheetWhileTheNextFingerArrivesBeforeLiveCommit() {
        Harness().use { f ->
            f.capture("red"); f.command("cover") { key = "red" }
            f.color("lime"); f.capture("green"); f.color("red")
            f.command("start") { key = "red"; destination = "green" }
            f.command("animate") { commit = true }
            f.awaitNativeColor(Color.GREEN)
            f.touch(MotionEvent.ACTION_DOWN, w - 5f)
            f.touch(MotionEvent.ACTION_MOVE, w - 41f)
            // The old live WebView is still red. A second finger must not
            // reopen that completed red leaf while its green cover is held.
            f.awaitNativeColor(Color.GREEN, 20, h / 2)
            f.touch(MotionEvent.ACTION_UP, w - 41f)
            f.command("move") { progress = 0.1f }
            f.awaitNativeColor(Color.GREEN, 20, h / 2)
            f.color("lime"); f.command("finish")
        }
    }

    @Test fun ignoresAnOldFinishAfterTheNextTurnHasStarted() {
        Harness().use { f ->
            f.capture("red"); f.command("cover") { key = "red" }
            f.color("lime"); f.capture("green"); f.color("red")
            f.command("start") { key = "red"; destination = "green"; turnId = 11 }
            f.command("animate") { commit = true; turnId = 11 }
            f.color("lime"); f.command("finish") { turnId = 11 }
            f.command("start") { key = "green"; destination = "red"; forward = false; turnId = 12 }
            f.command("finish") { turnId = 11 }
            instrumentation.runOnMainSync { assertEquals(1f, f.nativeView().host.alpha, 0f) }
            f.command("animate") { commit = true; turnId = 12 }
            f.awaitNativeColor(Color.RED)
            f.color("red"); f.command("finish") { turnId = 12 }
        }
    }

    @Test fun showsACurlWhenAFastFlickEndsBeforeTheNativeSceneStarts() {
        Harness().use { f ->
            f.capture("red"); f.command("cover") { key = "red" }
            f.color("lime"); f.capture("green"); f.color("red")
            f.command("start") { key = "red"; destination = "green"; progress = 1f; released = true }
            // With no finger left, a buffered 100% swipe used to start with
            // an empty leaf and skip animation entirely.
            val deadline = SystemClock.uptimeMillis() + 2000
            var visible = false
            while (!visible && SystemClock.uptimeMillis() < deadline) {
                val pixel = f.nativePixel(20, h / 2)
                visible = Color.red(pixel) > Color.green(pixel)
                if (!visible) Thread.sleep(16)
            }
            assertTrue("Fast released swipe still has a visible turning leaf", visible)
            f.command("animate") { commit = true; progress = 1f }
            f.awaitNativeColor(Color.GREEN)
            f.color("lime"); f.command("finish")
        }
    }

    @Test fun keepsFollowingJsMovesWhenTheNativeListenerMissedTheInitialDown() {
        Harness().use { f ->
            f.capture("red"); f.command("cover") { key = "red" }
            f.color("lime"); f.capture("green"); f.color("red")
            // A controller created during this touch has no native DOWN.
            f.command("start") { key = "red"; destination = "green"; progress = 0.1f }
            f.command("move") { progress = 0.5f }
            f.awaitNativeColor(Color.GREEN, 250, h / 2)
            f.command("animate") { commit = true; progress = 0.5f }
            f.color("lime"); f.command("finish")
        }
    }

    @Test fun aQueuedCompletionCannotSkipTheNextVisibleAnimation() {
        Harness().use { f ->
            f.capture("red"); f.command("cover") { key = "red" }
            f.color("lime"); f.capture("green"); f.color("red")
            f.command("start") { key = "red"; destination = "green"; progress = 0.2f; released = true }
            f.command("complete")
            val done = CountDownLatch(1)
            val error = AtomicReference<String>()
            instrumentation.runOnMainSync {
                f.paper.command(f.args("animate") { commit = true }) { _, message ->
                    error.set(message); done.countDown()
                }
                val animation = NativePaperTurn::class.java.getDeclaredField("animation").apply { isAccessible = true }
                assertNotNull("A quick following gesture must leave a visible settling animation", animation.get(f.paper))
                f.paper.command(f.args("complete")) { _, _ -> }
                val progress = NativePaperTurn::class.java.getDeclaredField("progress").apply { isAccessible = true }
                assertEquals("Repeated input must not snap the leaf straight to its final pose",
                    0.2f, progress.getFloat(f.paper), 0.001f)
            }
            assertTrue(done.await(4, TimeUnit.SECONDS)); assertNull(error.get())
            f.awaitNativeColor(Color.GREEN)
            f.color("lime"); f.command("finish")
        }
    }

    @Test fun everyTapPresentsCurvedFramesEvenWhenTheGlWorkerFallsBehind() {
        assumeFalse("RuntimeShader has no GL worker", runtimeShader)
        Harness().use { f ->
            f.capture("red"); f.command("cover") { key = "red" }
            f.color("lime"); f.capture("green"); f.color("red")
            for (turn in 0 until 3) {
                val forward = turn % 2 == 0
                f.command("start") {
                    key = if (forward) "red" else "green"
                    destination = if (forward) "green" else "red"
                    this.forward = forward; released = true
                }
                val curved = java.util.concurrent.atomic.AtomicInteger()
                val blocked = CountDownLatch(1)
                val release = CountDownLatch(1)
                val done = CountDownLatch(1)
                val error = AtomicReference<String>()
                instrumentation.runOnMainSync {
                    val canvas = f.glView()
                    canvas.surfaceTextureListener = object : android.view.TextureView.SurfaceTextureListener {
                        override fun onSurfaceTextureAvailable(t: android.graphics.SurfaceTexture, w: Int, h: Int) = canvas.onSurfaceTextureAvailable(t, w, h)
                        override fun onSurfaceTextureSizeChanged(t: android.graphics.SurfaceTexture, w: Int, h: Int) = canvas.onSurfaceTextureSizeChanged(t, w, h)
                        override fun onSurfaceTextureDestroyed(t: android.graphics.SurfaceTexture) = canvas.onSurfaceTextureDestroyed(t)
                        override fun onSurfaceTextureUpdated(t: android.graphics.SurfaceTexture) {
                            val image = canvas.bitmap!!
                            try {
                                val first = image.getPixel(w / 8, h / 2)
                                if ((2..6).any { absColor(first, image.getPixel(w * it / 8, h / 2)) > 10 }) curved.incrementAndGet()
                            } finally { image.recycle() }
                            canvas.onSurfaceTextureUpdated(t)
                        }
                    }
                    val worker = NativePaperView::class.java.getDeclaredField("worker").apply { isAccessible = true }.get(canvas) as Handler
                    worker.post { blocked.countDown(); release.await(2, TimeUnit.SECONDS) }
                    f.paper.command(f.args("animate") { commit = true }) { _, message -> error.set(message); done.countDown() }
                    f.paper.command(f.args("complete")) { _, _ -> }
                }
                assertTrue(blocked.await(2, TimeUnit.SECONDS))
                Thread.sleep(200) // Longer than the accelerated animation's whole clock.
                release.countDown()
                assertTrue(done.await(4, TimeUnit.SECONDS)); assertNull(error.get())
                assertTrue("Tap $turn must present multiple curved frames, not just its final page", curved.get() >= 2)
                f.color(if (forward) "lime" else "red"); f.command("finish")
            }
        }
    }

    @Test fun cancellingAnUnpresentedFrameDoesNotCompleteTheFollowingTurn() {
        assumeFalse("RuntimeShader has no GL worker to hold a frame on", runtimeShader)
        Harness().use { f ->
            f.capture("red"); f.command("cover") { key = "red" }
            f.color("lime"); f.capture("green"); f.color("red")
            f.command("start") { key = "red"; destination = "green"; progress = 0.2f }
            val release = CountDownLatch(1)
            val done = CountDownLatch(1)
            val result = AtomicReference<JSObject>()
            instrumentation.runOnMainSync {
                val worker = NativePaperView::class.java.getDeclaredField("worker").apply { isAccessible = true }.get(f.glView()) as Handler
                worker.post { release.await(2, TimeUnit.SECONDS) }
                f.paper.command(f.args("animate") { commit = true }) { value, _ -> result.set(value); done.countDown() }
            }
            Thread.sleep(40)
            f.command("cancel")
            release.countDown()
            assertTrue(done.await(4, TimeUnit.SECONDS))
            assertTrue(result.get().getBoolean("cancelled"))
            f.awaitNativeColor(Color.RED); f.command("finish")
            f.command("start") { key = "red"; destination = "green"; turnId = 1 }
            f.command("animate") { commit = true; turnId = 1 }
            f.awaitNativeColor(Color.GREEN)
            f.color("lime"); f.command("finish") { turnId = 1 }
        }
    }

    @Test fun startsFallbackSettlementAtTheVisiblePoseInsteadOfJumpingToAQueuedRelease() {
        Harness().use { f ->
            f.capture("red"); f.command("cover") { key = "red" }
            f.color("lime"); f.capture("green"); f.color("red")
            f.command("start") { key = "red"; destination = "green"; progress = 0.1f }
            f.command("move") { progress = 0.4f }
            val done = CountDownLatch(1)
            val error = AtomicReference<String>()
            var startProgress = -1f
            instrumentation.runOnMainSync {
                f.paper.command(f.args("animate") { commit = true; progress = 1f }) { _, message ->
                    error.set(message); done.countDown()
                }
                val field = NativePaperTurn::class.java.getDeclaredField("progress").apply { isAccessible = true }
                startProgress = field.getFloat(f.paper)
            }
            assertTrue(done.await(4, TimeUnit.SECONDS)); assertNull(error.get())
            f.awaitNativeColor(Color.GREEN)
            assertEquals("Settlement starts at the visible leaf, not the queued 100% release", 0.4f, startProgress, 0.001f)
            f.color("lime"); f.command("finish")
        }
    }

    @Test fun theFastChannelTakesOnlyPreviewHintsFromTheAppDocument() {
        assumeTrue(androidx.webkit.WebViewFeature.isFeatureSupported(androidx.webkit.WebViewFeature.WEB_MESSAGE_LISTENER))
        val hint = """{"owner":7,"generation":9,"turnId":5,"key":"here","previous":"back","columns":1,
            "rtl":true,"screenX":20.25,"screenY":43,"x":0,"y":0,"width":400,"height":700}"""
        assertNull(parsePaperPreview("{"))
        assertNull(parsePaperPreview(hint)?.downTime)
        assertEquals(1234L, parsePaperPreview(hint.replace("{", """{"downTime":1234,"""))?.downTime)
        assertNull(parsePaperPreview(hint.replace("{", """{"downTime":null,""")))
        assertNull(parsePaperPreview(hint.replace("400", "0")))
        assertNull(parsePaperPreview(hint.replace("here", "a".repeat(4096))))
        Harness().use { f ->
            val received = mutableListOf<NativePaperArgs>()
            val done = CountDownLatch(1)
            instrumentation.runOnMainSync {
                addPaperPreviewChannel(f.web) { received.add(it); done.countDown() }
                f.web.loadDataWithBaseURL("http://tauri.localhost/", """
                    <body><iframe></iframe><script>
                    const hint = $hint;
                    frames[0].readestPaperPreview?.postMessage(JSON.stringify({...hint,key:'frame'}));
                    readestPaperPreview.postMessage(JSON.stringify({...hint,op:'start'}));
                    readestPaperPreview.postMessage(JSON.stringify(hint));
                    </script></body>
                """, "text/html", "UTF-8", null)
            }
            assertTrue("App hint arrived", done.await(5, TimeUnit.SECONDS))
            instrumentation.waitForIdleSync()
            val args = received.single()
            assertEquals("here", args.key)
            assertEquals("", args.next)
            assertEquals("back", args.previous)
            assertEquals(7, args.owner)
            assertEquals(9, args.generation)
            assertEquals(5, args.turnId)
            assertEquals(20.25f, args.screenX, 0f)
            assertTrue(args.rtl)
        }
    }

    @Test fun readsOnlyTheMatchingCompletedTurnStepWithoutReplayingIt() {
        Harness().use { f ->
            f.capture("front")
            f.color("blue")
            f.capture("back")
            val result = f.command("start") {
                key = "front"; destination = "back"; forward = true
                requestId = 9; turnId = 4; progress = 0.3f
            }
            val seen = ArrayList<String>()
            fun ask(token: String) = f.paper.readStatus(token) { seen.add(it.toString()) }
            instrumentation.runOnMainSync {
                for (wrong in listOf("2/0/4/start/9", "1/2/4/start/9", "1/0/5/start/9",
                    "1/0/4/animate/9", "1/0/4/start/8")) ask(wrong)
                assertTrue("A different reader or step must not release this turn", seen.isEmpty())
                ask("1/0/4/start/9")
                assertEquals(listOf(result.toString()), seen)
            }
            f.command("animate") { turnId = 4; requestId = 10; commit = true }
            val finished = CountDownLatch(1)
            instrumentation.runOnMainSync {
                f.holdPresentation = true
                f.paper.command(f.args("finish") { turnId = 4; requestId = 11 }) { _, _ -> finished.countDown() }
                ask("1/0/4/start/9")
                ask("1/0/4/finish/11")
                assertEquals("An unfinished handoff is never acknowledged early", 1, seen.size)
                f.heldPresentations.toList().forEach { it() }
            }
            assertTrue(finished.await(3, TimeUnit.SECONDS))
            instrumentation.runOnMainSync {
                assertEquals(2, seen.size)
                f.paper.dispose()
                ask("1/0/4/finish/11")
                assertEquals("Closing the reader clears its receipt", 2, seen.size)
            }
        }
    }

    @Test fun statusChannelIsReadOnlyAndOnlyRespondsToTheAppFrame() {
        Harness().use { f ->
            val received = mutableListOf<String>()
            val done = CountDownLatch(1)
            instrumentation.runOnMainSync {
                addPaperStatusChannel(f.web) { key, reply ->
                    received.add(key)
                    reply(JSObject().put("cancelled", true))
                }
                f.web.loadDataWithBaseURL("http://tauri.localhost/", """
                    <body><iframe></iframe><script>
                    frames[0].readestPaperStatus?.postMessage('frame');
                    readestPaperStatus.addEventListener('message', e => {
                      const response = JSON.parse(e.data);
                      if (response.ticket === 'main' && response.result.cancelled) document.title='received';
                    });
                    readestPaperStatus.postMessage('main');
                    </script></body>
                """, "text/html", "UTF-8", null)
                f.web.webChromeClient = object : android.webkit.WebChromeClient() {
                    override fun onReceivedTitle(view: WebView, title: String?) {
                        if (title == "received") done.countDown()
                    }
                }
            }
            assertTrue("Status reaches the calling app frame", done.await(4, TimeUnit.SECONDS))
            assertEquals(listOf("main"), received)
        }
    }

    /** Keep the offer and the motion samples in the same UI task, so the test
     * cannot accidentally exercise the long-press path on a busy emulator. */
    private fun offer(f: Harness, afterMove: Boolean = false, adjust: NativePaperArgs.() -> Unit = {}) {
        instrumentation.runOnMainSync {
            val scale = f.web.resources.displayMetrics.density
            val now = SystemClock.uptimeMillis()
            fun input(action: Int, x: Float) {
                val event = MotionEvent.obtain(now, now, action, x, h / 2f, 0)
                f.paper.touch(event); event.recycle()
            }
            input(MotionEvent.ACTION_DOWN, w - 5f)
            val args = f.args("prime") {
                key = "red"; next = "green"; turnId = 1
                screenX = (w - 5f) / scale; screenY = h / 2f / scale
                adjust()
            }
            fun send() = f.paper.command(args) { _, error -> assertNull(error) }
            if (!afterMove) send()
            input(MotionEvent.ACTION_MOVE, w - 7f)
            assertEquals(idlePaperAlpha(runtimeShader), f.nativeView().host.alpha, 0f)
            input(MotionEvent.ACTION_MOVE, w * 0.35f)
            if (afterMove) {
                assertEquals(idlePaperAlpha(runtimeShader), f.nativeView().host.alpha, 0f)
                send()
            }
            assertFalse("Only start may claim the drag", f.paper.isNativePaperDragging())
        }
    }

    @Test fun onlyAFreshOfferCanShowAnEarlyPoseAndCancellationRestoresTheLivePage() {
        Harness().use { f ->
            f.capture("red"); f.color("lime"); f.capture("green"); f.color("red"); f.command("idle")
            fun alpha() = f.nativeView().host.alpha
            val idle = idlePaperAlpha(runtimeShader)
            offer(f) { screenX += 70f }; assertEquals(idle, alpha(), 0f)
            offer(f) { downTime = 0L }; assertEquals(idle, alpha(), 0f)
            offer(f) { generation++ }; assertEquals(idle, alpha(), 0f)
            offer(f) { owner++ }; assertEquals(idle, alpha(), 0f)
            offer(f) { width /= 2 }; assertEquals(idle, alpha(), 0f)
            offer(f) { next = "missing" }; assertEquals(idle, alpha(), 0f)
            offer(f) { rtl = true }; assertEquals(idle, alpha(), 0f)
            offer(f)
            assertEquals(if (runtimeShader) 1f else idle, alpha(), 0f)
            f.touch(MotionEvent.ACTION_CANCEL, w * 0.35f)
            assertEquals(idle, alpha(), 0f)
            offer(f, afterMove = true) { rtl = true; previous = "green" }
            assertEquals(if (runtimeShader) 1f else idle, alpha(), 0f)
            Thread.sleep(150)
            instrumentation.waitForIdleSync()
            assertEquals(idle, alpha(), 0f)
            assertEquals(Color.RED, f.activityPixel())
        }
    }

    @Test fun unbatchedInputEndsAtTheFirstDecisiveMotionAndCannotOutliveTheContact() {
        assumeTrue(runtimeShader)
        Harness().use { f ->
            f.capture("red"); f.color("lime"); f.capture("green"); f.color("red"); f.command("idle")
            val field = NativePaperTurn::class.java.getDeclaredField("immediateInput").apply { isAccessible = true }
            instrumentation.runOnMainSync {
                val now = SystemClock.uptimeMillis()
                fun send(action: Int, x: Float, y: Float = h / 2f) {
                    val e = MotionEvent.obtain(now, now, action, x, y, 0)
                    try { f.paper.touch(e) } finally { e.recycle() }
                }
                send(MotionEvent.ACTION_DOWN, w / 2f)
                assertTrue(field.getBoolean(f.paper))
                send(MotionEvent.ACTION_MOVE, w / 2f + 1)
                assertTrue(field.getBoolean(f.paper))
                send(MotionEvent.ACTION_MOVE, w - 5f)
                assertFalse(field.getBoolean(f.paper))
                send(MotionEvent.ACTION_UP, w - 5f)
                send(MotionEvent.ACTION_DOWN, w / 2f)
                send(MotionEvent.ACTION_MOVE, w / 2f, h - 5f)
                assertFalse(field.getBoolean(f.paper))
                send(MotionEvent.ACTION_DOWN, w / 2f)
                send(MotionEvent.ACTION_CANCEL, w / 2f)
                assertFalse(field.getBoolean(f.paper))
                send(MotionEvent.ACTION_DOWN, w / 2f)
                assertTrue(field.getBoolean(f.paper))
            }
            Thread.sleep(90)
            instrumentation.runOnMainSync {
                assertFalse(field.getBoolean(f.paper))
                assertEquals(0f, f.nativeView().host.alpha, 0f)
            }
        }
    }

    @Test fun confirmedPreviewTracksTheFingerAndSurvivesItsOldTimeout() {
        Harness().use { f ->
            f.capture("red"); f.color("lime"); f.capture("green"); f.color("red"); f.command("idle")
            offer(f)
            val started = f.command("start") { key = "red"; destination = "green"; turnId = 1 }
            assertTrue(started.getBoolean("touchTracked"))
            f.awaitNativeColor(Color.GREEN, w - 5, h / 2)
            Thread.sleep(120)
            assertEquals(1f, f.nativeView().host.alpha, 0f)
            f.touch(MotionEvent.ACTION_UP, w * 0.35f)
            f.command("animate") { turnId = 1; commit = false }
            f.awaitNativeColor(Color.RED)
            f.command("finish") { turnId = 1 }
        }
    }

    @Test fun earlySwipeWithoutAClaimLeavesTheWebViewVisibleAndBothPagesUsable() {
        Harness().use { f ->
            f.capture("red")
            f.color("lime"); f.capture("green")
            f.command("idle")
            f.touch(MotionEvent.ACTION_DOWN, w - 5f)
            f.touch(MotionEvent.ACTION_MOVE, w - 45f)
            instrumentation.runOnMainSync {
                assertFalse(f.paper.isNativePaperDragging())
                assertEquals(idlePaperAlpha(runtimeShader), f.nativeView().host.alpha, 0f)
            }
            f.touch(MotionEvent.ACTION_CANCEL, w - 45f)
            assertTrue(absColor(Color.GREEN, f.activityPixel()) < 5)
            f.command("start") { key = "green"; destination = "red"; progress = 0.25f }
            f.command("animate") { commit = true }
            f.awaitNativeColor(Color.RED)
            f.command("finish")
        }
    }

    @Test fun followsNativeTouchAndKeepsThePreviousSheetUntilTheLivePageIsPresented() {
        Harness().use { f ->
            f.capture("one"); f.command("cover") { key = "one" }
            f.color("rgb(0,255,0)"); f.capture("two"); f.color("red")
            f.touch(MotionEvent.ACTION_DOWN, w - 5f)
            val started = f.command("start") { key = "one"; destination = "two" }
            assertTrue(started.getBoolean("touchTracked"))
            f.touch(MotionEvent.ACTION_MOVE, w * 0.4f)
            f.awaitNativeColor(Color.GREEN, w - 5, h / 2) // No JS move command.
            f.touch(MotionEvent.ACTION_UP, w * 0.4f)
            f.command("animate") { commit = true }
            f.awaitNativeColor(Color.GREEN)
            f.color("rgb(0,255,0)"); f.command("finish")

            f.command("start") { key = "two"; destination = "one"; forward = false }
            f.awaitNativeColor(Color.GREEN)
            f.command("animate") { commit = true }
            f.awaitNativeColor(Color.RED)
            assertEquals(Color.GREEN, f.activityPixel()) // Old live page still covered.
            f.color("red"); f.command("finish")
            assertEquals(Color.RED, f.activityPixel())
            instrumentation.runOnMainSync { assertTrue(f.nativeView().host.alpha < 0.01f) }
        }
    }

    @Test fun cancelsAnInFlightNativeCaptureWithoutAResultBitmap() {
        Harness().use { f ->
            val completed = CountDownLatch(2)
            val captured = AtomicReference<JSObject>()
            val error = AtomicReference<String>()
            instrumentation.runOnMainSync {
                f.paper.command(f.args("capture") { key = "obsolete"; requestId = 41 }) { result, message ->
                    captured.set(result); if (message != null) error.set(message); completed.countDown()
                }
                f.paper.command(f.args("abortCapture") { requestId = 41 }) { _, message ->
                    if (message != null) error.set(message); completed.countDown()
                }
            }
            assertTrue(completed.await(3, TimeUnit.SECONDS)); assertNull(error.get())
            assertFalse(captured.get().getBoolean("ready"))
            assertFalse(captured.get().has("data"))
            f.capture("one"); f.command("cover") { key = "one" }; f.awaitNativeColor(Color.RED)
        }
    }

    @Test fun honoursCancellationThatArrivesBeforeTheFirstCapture() {
        Harness().use { f ->
            f.command("abortCapture") { requestId = 42 }
            val cancelled = f.command("capture") { key = "obsolete"; requestId = 42 }
            assertFalse(cancelled.getBoolean("ready"))
            f.capture("current"); f.command("cover") { key = "current" }
            f.awaitNativeColor(Color.RED)
        }
    }

    @Test fun aStaleReplacementUploadKeepsTheResidentPage() {
        Harness().use { f ->
            f.capture("current")
            // The replacement is valid when its upload starts and stale once
            // its pixels are on the GPU.
            val done = CountDownLatch(1)
            var accepted = true
            var keys = emptyList<String>()
            instrumentation.runOnMainSync {
                val bitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.BLUE) }
                var checks = 0
                f.nativeView().upload("current", bitmap, { checks++ == 0 }) { ok, resident, _ ->
                    accepted = ok; keys = resident; done.countDown()
                }
            }
            assertTrue(done.await(3, TimeUnit.SECONDS))
            assertFalse(accepted)
            assertTrue("The resident page stays in the bank", "current" in keys)
            f.command("cover") { key = "current" }
            f.awaitNativeColor(Color.RED)
        }
    }

    @Test fun aRecentlyDrawnPageIsStillAvailableWhenTheReaderReverses() {
        Harness().use { f ->
            val limit = maxResidentPages(f.activity)
            f.capture("return")
            f.capture("cold")
            for (i in 2 until limit) f.capture("page-$i")
            f.command("cover") { key = "return" }
            f.awaitNativeColor(Color.RED)
            f.command("cover") { key = "page-2" }
            val keys = f.capture("ahead").getJSONArray("keys")
            val bank = (0 until keys.length()).map { keys.getString(it) }
            assertEquals(limit, bank.size)
            assertTrue(bank.containsAll(listOf("return", "page-2", "ahead")))
            assertFalse("Evict the unused page instead of the one just shown", "cold" in bank)
        }
    }

    @Test fun removesAnUploadedAbortedPageBeforeReportingTheTextureBank() {
        Harness().use { f ->
            f.capture("obsolete")
            f.command("abortCapture") { requestId = f.request }
            val next = f.capture("current")
            assertFalse(next.getJSONArray("keys").toString().contains("obsolete"))
            f.command("cover") { key = "current" }
            f.awaitNativeColor(Color.RED)
            val limit = maxResidentPages(f.activity)
            for (i in 1..limit) {
                val keys = f.capture("page-$i").getJSONArray("keys")
                val bank = (0 until keys.length()).map { keys.getString(it) }
                assertEquals(minOf(i + 1, limit), bank.size)
                assertTrue("current" in bank && "page-$i" in bank)
                assertFalse("obsolete" in bank)
            }
        }
    }

    @Test fun repeatedlyCompletesAnimationTailsWithoutExposingTheOldLivePage() {
        Harness().use { f ->
            f.capture("red"); f.command("cover") { key = "red" }
            f.color("lime"); f.capture("green"); f.color("red")
            for (turn in 0 until 8) {
                val forwards = turn % 2 == 0
                val source = if (forwards) "red" else "green"
                val target = if (forwards) "green" else "red"
                f.command("start") { key = source; destination = target; forward = forwards }
                val done = CountDownLatch(2)
                val error = AtomicReference<String>()
                instrumentation.runOnMainSync {
                    for (op in listOf("animate", "complete")) {
                        f.paper.command(f.args(op) { commit = true }) { _, message ->
                            if (message != null) error.set(message)
                            done.countDown()
                        }
                    }
                }
                assertTrue(done.await(4, TimeUnit.SECONDS)); assertNull(error.get())
                f.awaitNativeColor(if (forwards) Color.GREEN else Color.RED)
                assertEquals(if (forwards) Color.RED else Color.GREEN, f.activityPixel())
                f.color(if (forwards) "lime" else "red")
                f.command("finish")
                assertEquals(if (forwards) Color.GREEN else Color.RED, f.activityPixel())
            }
        }
    }

    /** Pages a | b (current, red) | c (destination, lime) are resident and the turn b -> c is settling. */
    private fun settling(f: Harness): Pair<CountDownLatch, AtomicReference<Pair<JSObject?, String?>>> {
        f.color("yellow"); f.capture("a")
        f.color("red"); f.capture("b"); f.command("cover") { key = "b" }
        f.color("lime"); f.capture("c"); f.color("red")
        f.command("start") { key = "b"; destination = "c"; progress = 0.3f }
        val done = CountDownLatch(1)
        val out = AtomicReference<Pair<JSObject?, String?>>()
        instrumentation.runOnMainSync {
            f.paper.command(f.args("animate") { commit = true }) { value, error -> out.set(value to error); done.countDown() }
        }
        return done to out
    }

    private fun Harness.speculative(key: String, configure: NativePaperArgs.() -> Unit = {}) =
        command("capture") { this.key = key; requestId = ++request; allowActive = true; configure() }

    private fun assertSettled(done: CountDownLatch, out: AtomicReference<Pair<JSObject?, String?>>) {
        assertTrue("animate completed", done.await(4, TimeUnit.SECONDS))
        assertNull("animate error", out.get().second)
        assertFalse("animate cancelled", out.get().first?.optBoolean("cancelled") ?: true)
    }

    @Test fun defersRuntimeNavigationWithoutSchedulingCaptureOnTheRenderThread() {
        Harness().use { f ->
            f.capture("red"); f.command("cover") { key = "red" }
            f.color("lime"); f.capture("green"); f.color("red")
            val started = f.command("start") { key = "red"; destination = "green" }
            assertFalse(started.getBoolean("canPipelineCapture"))
            assertEquals(runtimeShader, started.getBoolean("deferNavigation"))
            f.command("animate") { commit = true }
            f.command("finish")
        }
    }

    @Test fun onlyACompletedPreContactCopyMayBeReusedByTheNextSwipe() {
        assumeTrue("RuntimeShader handoff", runtimeShader)
        Harness().use { f ->
            f.capture("red")
            f.command("cover") { key = "red" }
            f.color("lime"); f.capture("green")
            f.command("start") { key = "red"; destination = "green"; turnId = 7 }
            f.command("animate") { commit = true; turnId = 7 }
            f.color("blue")
            assertTrue(f.speculative("blue").getBoolean("ready"))
            f.touch(MotionEvent.ACTION_DOWN, w - 5f)
            val ack = f.command("abortCapture") { requestId = f.request; key = "blue"; turnId = 7 }
            assertTrue(ack.optBoolean("retained"))
            f.color("red")
            assertTrue(f.speculative("late").getBoolean("ready"))
            val late = f.command("abortCapture") { requestId = f.request; key = "late"; turnId = 7 }
            assertFalse(late.optBoolean("retained"))
            f.touch(MotionEvent.ACTION_UP, w - 5f)
            // A delayed callback can run after a very short tap has ended.
            assertTrue(f.speculative("after-up").getBoolean("ready"))
            val afterUp = f.command("abortCapture") { requestId = f.request; key = "after-up"; turnId = 7 }
            assertFalse(afterUp.optBoolean("retained"))
            f.color("lime"); f.command("finish") { turnId = 7 }
            f.command("start") { key = "green"; destination = "blue"; turnId = 8 }
            f.command("animate") { commit = true; turnId = 8 }
            f.awaitNativeColor(Color.BLUE)
            f.color("blue"); f.command("finish") { turnId = 8 }
        }
    }

    @Test fun capturesThePageAfterNextWhileACommittedTurnSettles() {
        Harness().use { f ->
            val (done, out) = settling(f)
            f.color("blue")
            val result = f.speculative("d")
            assertTrue("speculative capture accepted: $result", result.optBoolean("ready", false))
            val array = result.getJSONArray("keys")
            val bank = (0 until array.length()).map { array.getString(it) }
            assertTrue("live pages kept and d added: $bank", bank.containsAll(listOf("b", "c", "d")))
            assertEquals("unused page retained only with room: $bank", maxResidentPages(f.activity) > 3, "a" in bank)
            assertSettled(done, out)
            f.awaitNativeColor(Color.GREEN)
            f.command("finish")
            // The next turn starts from resident pages only.
            f.command("start") { key = "c"; destination = "d"; turnId = 1 }
            f.command("animate") { commit = true; turnId = 1 }
            f.awaitNativeColor(Color.BLUE)
            f.command("finish") { turnId = 1 }
        }
    }

    @Test fun refusesUnflaggedAndLivePageCapturesWhileATurnSettles() {
        Harness().use { f ->
            val (done, out) = settling(f)
            f.color("blue")
            assertFalse(f.command("capture") { key = "d"; requestId = ++f.request }.optBoolean("ready", true))
            assertFalse(f.speculative("c").optBoolean("ready", true))
            assertFalse(f.speculative("b").optBoolean("ready", true))
            assertSettled(done, out)
            f.awaitNativeColor(Color.GREEN)
            f.command("finish")
        }
    }

    @Test fun keepsTheSettleWhenASpeculativeCaptureHasNoPixels() {
        Harness().use { f ->
            val (done, out) = settling(f)
            // A CSS size that rounds to no device pixels.
            val density = f.activity.resources.displayMetrics.density
            assertFalse(f.speculative("d") { width = 0.1f / density }.optBoolean("ready", true))
            assertSettled(done, out)
            f.awaitNativeColor(Color.GREEN)
            f.command("finish")
        }
    }

    @Test fun keepsTheSettleWhenASpeculativeUploadFails() {
        // RuntimeShader reads a pixel at (2,2) before storing a page, so a 1 px page fails its upload.
        assumeTrue(runtimeShader)
        Harness().use { f ->
            val (done, out) = settling(f)
            val density = f.activity.resources.displayMetrics.density
            assertFalse(f.speculative("d") { width = 1f / density; height = 1f / density }.optBoolean("ready", true))
            assertSettled(done, out)
            f.awaitNativeColor(Color.GREEN)
            f.command("finish")
        }
    }
}

/** The same controller tests on the API 33+ RuntimeShader surface. */
@RunWith(AndroidJUnit4::class)
class NativePaperTurnRuntimeShaderTest : NativePaperTurnTest() {
    override val runtimeShader = true

    @Before fun needsRuntimeShader() = assumeTrue(Build.VERSION.SDK_INT >= 33)

    @Test fun switchingBetweenOneAndTwoColumnsReusesTheRuntimeSurface() {
        Harness().use { f ->
            f.capture("red")
            val surface = f.nativeView()
            f.capture("red", columns = 2); f.command("cover") { key = "red" }
            assertTrue(surface === f.nativeView())
            f.color("lime"); f.capture("green", columns = 2); f.color("red")
            f.command("start") { key = "red"; destination = "green"; columns = 2 }
            f.command("animate") { commit = true }
            f.awaitNativeColor(Color.GREEN)
            f.color("lime"); f.command("finish")
            f.capture("green"); f.command("cover") { key = "green" }
            assertTrue(surface === f.nativeView())
            f.color("red"); f.capture("red")
            f.command("start") { key = "green"; destination = "red" }
            f.command("animate") { commit = true }
            f.awaitNativeColor(Color.RED)
            f.color("red"); f.command("finish")
        }
    }
}
