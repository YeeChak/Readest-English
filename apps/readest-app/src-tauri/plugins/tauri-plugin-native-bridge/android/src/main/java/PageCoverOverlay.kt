package com.readest.native_bridge

import android.app.Activity
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Rect
import android.graphics.drawable.ColorDrawable
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.PixelCopy
import android.view.WindowManager
import android.webkit.WebView
import android.widget.ImageView
import android.widget.PopupWindow
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject

internal class PageCoverOverlay(
    private val activity: Activity,
    private val currentWebView: () -> WebView?,
) {
    private var pageCoverToken = 0
    private val pageCovers = mutableMapOf<Int, Pair<PopupWindow, Bitmap>>()

    fun dispose() {
        pageCovers.values.forEach { (popup, bitmap) ->
            popup.dismiss()
            bitmap.recycle()
        }
        pageCovers.clear()
    }

    /** A separate window freezes the visible page while PixelCopy reads the
     * activity window underneath. A View overlay would be captured again. */
    fun cover(invoke: Invoke) {
        val args = invoke.parseArgs(CaptureWebviewRegionArgs::class.java)
        activity.runOnUiThread {
            val webView = currentWebView()
            if (webView == null || activity.isFinishing || activity.isDestroyed) {
                invoke.reject("WebView not available")
                return@runOnUiThread
            }
            val (x, y, width, height) = webViewRegion(args.x, args.y, args.width, args.height,
                webView.resources.displayMetrics.density, webView.width, webView.height)
            val location = IntArray(2)
            webView.getLocationInWindow(location)
            val left = location[0] + x
            val top = location[1] + y
            if (width <= 0 || height <= 0) {
                invoke.reject("Empty cover region")
                return@runOnUiThread
            }
            val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
            try {
                PixelCopy.request(activity.window, Rect(left, top, left + width, top + height),
                    bitmap, { result ->
                        if (result != PixelCopy.SUCCESS || activity.isFinishing || activity.isDestroyed) {
                            bitmap.recycle()
                            invoke.reject("Page cover capture failed: $result")
                            return@request
                        }
                        try {
                            val image = ImageView(activity).apply {
                                setImageBitmap(bitmap)
                                scaleType = ImageView.ScaleType.FIT_XY
                            }
                            val popup = PopupWindow(image, width, height, false).apply {
                                animationStyle = 0
                                enterTransition = null
                                exitTransition = null
                                isTouchable = false
                                isClippingEnabled = false
                                // Stay under the keyboard: Android drops IME touches that pass through this window (#7171).
                                inputMethodMode = PopupWindow.INPUT_METHOD_NEEDED
                                softInputMode = WindowManager.LayoutParams.SOFT_INPUT_ADJUST_NOTHING
                                setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
                                if (Build.VERSION.SDK_INT >= 29) setIsLaidOutInScreen(true)
                            }
                            val screen = IntArray(2)
                            webView.getLocationOnScreen(screen)
                            popup.showAtLocation(webView, Gravity.TOP or Gravity.LEFT,
                                screen[0] + x, screen[1] + y)
                            val token = ++pageCoverToken
                            pageCovers[token] = Pair(popup, bitmap)
                            // Resolve after the popup's first draw, before JS
                            // removes its covering canvas for the next capture.
                            image.postOnAnimation { image.postOnAnimation {
                                invoke.resolve(JSObject().put("token", token))
                            } }
                        } catch (error: Exception) {
                            bitmap.recycle()
                            invoke.reject("Cannot cover page: ${error.message}")
                        }
                    }, Handler(Looper.getMainLooper()))
            } catch (error: IllegalArgumentException) {
                bitmap.recycle()
                invoke.reject("Cover region out of bounds: ${error.message}")
            }
        }
    }

    fun uncover(invoke: Invoke) {
        val args = invoke.parseArgs(UncoverWebviewRegionArgs::class.java)
        activity.runOnUiThread {
            pageCovers.remove(args.token)?.let { (popup, bitmap) ->
                popup.dismiss()
                bitmap.recycle()
            }
            invoke.resolve()
        }
    }
}
