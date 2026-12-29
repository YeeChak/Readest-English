package com.readest.native_bridge

import android.app.ActivityManager
import android.content.Context
import android.graphics.Bitmap
import android.view.View

internal fun maxResidentPages(context: Context): Int {
    val am = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
    return if (am?.isLowRamDevice == true) 3 else 5
}

/** API 33+ uses [NativePaperRuntimeView] for both layouts, with [NativePaperView] as fallback. */
internal interface PaperSurface {
    /** The view the popup window hosts. */
    val host: View
    var onFailure: ((Exception) -> Unit)?
    val supportsFlip: Boolean
    val usesRuntimeShader: Boolean get() = false
    val drawQueued: Boolean get() = false
    fun prepareSwipe() {}

    /** Release staging pixels on the upload thread unless the page takes ownership.
     * A non-null idleReplace forbids normal LRU eviction. Empty means free space only. */
    fun upload(key: String, bitmap: Bitmap, valid: () -> Boolean, release: (Bitmap) -> Unit = { it.recycle() },
               idleReplace: String? = null,
               done: (Boolean, List<String>, Exception?) -> Unit)
    fun scene(from: String, to: String, forwards: Boolean, mirrored: Boolean,
              p: Float, y: Float, spreadColumns: Int, done: (Exception?) -> Unit)
    fun setFlip(frame: FloatArray?)
    fun draw(p: Float, y: Float)
    fun drawPresented(p: Float, y: Float, done: (Exception?) -> Unit)
    fun discardPresentation()
    fun clear(preserveScene: Boolean)
    fun drop(key: String, valid: () -> Boolean, done: () -> Unit)
    fun dispose()
}
