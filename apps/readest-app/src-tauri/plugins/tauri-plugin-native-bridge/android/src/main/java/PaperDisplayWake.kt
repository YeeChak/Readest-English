package com.readest.native_bridge

import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.PorterDuff
import android.os.SystemClock
import android.util.Log
import android.view.Surface
import android.view.SurfaceControl
import android.view.View
import androidx.annotation.RequiresApi

/** Keep the layer visible across at least one whole refresh so that the
 * show and hide cannot normally collapse into a single composition. */
internal class PaperDisplayPulse(
    private val postFrame: (Runnable) -> Unit,
    private val afterFrame: (Runnable) -> Boolean,
    private val removeFrame: (Runnable) -> Unit,
    private val visible: (Boolean) -> Boolean,
) : Runnable, AutoCloseable {
    private enum class Phase { IDLE, FIRST_FRAME, SECOND_FRAME, HIDE, CLOSED }
    private var phase = Phase.IDLE
    private var nextAllowed = 0L

    fun begin(down: Long, now: Long): Boolean {
        if (phase != Phase.IDLE || down < nextAllowed || now - down !in 0L..16L) return false
        if (!visible(true)) return false
        nextAllowed = down + 250L
        phase = Phase.FIRST_FRAME
        postFrame(this)
        return true
    }

    override fun run() {
        when (phase) {
            Phase.FIRST_FRAME -> {
                phase = Phase.SECOND_FRAME
                postFrame(this)
            }
            Phase.SECOND_FRAME -> {
                // The page may draw in this traversal. Submit the hide transaction
                // after it returns to the main loop, without waiting for another vsync.
                phase = Phase.HIDE
                if (!afterFrame(this)) hide()
            }
            Phase.HIDE -> hide()
            Phase.IDLE, Phase.CLOSED -> Unit
        }
    }

    private fun hide() {
        phase = Phase.IDLE
        visible(false)
    }

    fun end() {
        if (phase == Phase.IDLE || phase == Phase.CLOSED) return
        removeFrame(this)
        hide()
    }

    override fun close() {
        end()
        phase = Phase.CLOSED
    }
}

/**
 * An idle display can present the first page buffer a refresh late even when
 * HWUI finishes on time. Wake composition at DOWN without invalidating the
 * page window or exposing a cached page before the WebView authorizes a swipe.
 * The child has a permanently clear buffer, no input channel and no draw loop.
 */
@RequiresApi(33)
internal class PaperDisplayWake(private val host: View) {
    private var layer: SurfaceControl? = null
    private var pulse: PaperDisplayPulse? = null

    fun attach() {
        if (layer != null || !host.isHardwareAccelerated || (host.display?.refreshRate ?: 0f) < 90f) return
        val root = host.rootSurfaceControl ?: return
        try {
            val child = SurfaceControl.Builder().setName("Readest paper wake")
                .setBufferSize(8, 8).setFormat(PixelFormat.RGBA_8888).build()
            layer = child
            val surface = Surface(child)
            try {
                val canvas = surface.lockCanvas(null)
                canvas.drawColor(Color.TRANSPARENT, PorterDuff.Mode.CLEAR)
                surface.unlockCanvasAndPost(canvas)
            } finally {
                surface.release()
            }
            val transaction = root.buildReparentTransaction(child) ?: return detach()
            transaction.use { it.setVisibility(child, false).apply() }
            pulse = PaperDisplayPulse(host::postOnAnimation, host::post, { host.removeCallbacks(it) }) { show ->
                try {
                    SurfaceControl.Transaction().use { it.setVisibility(child, show).apply() }
                    true
                } catch (e: RuntimeException) {
                    // A lost window must never interfere with the touch sequence.
                    releaseLayer()
                    false
                }
            }
        } catch (e: Exception) {
            Log.w("ReadestPaper", "Display warm-up unavailable: ${e.message}")
            detach()
        }
    }

    fun begin(down: Long): Boolean = pulse?.begin(down, SystemClock.uptimeMillis()) == true

    fun end() {
        pulse?.end()
    }

    fun detach() {
        pulse?.close()
        releaseLayer()
    }

    private fun releaseLayer() {
        pulse = null
        val child = layer ?: return
        layer = null
        try {
            SurfaceControl.Transaction().use { it.reparent(child, null).apply() }
        } catch (_: RuntimeException) {
            // The parent window may already be gone.
        } finally {
            child.release()
        }
    }
}
