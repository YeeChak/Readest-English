package com.readest.native_bridge

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * [NativePaperMesh]'s curl as a smooth surface, for the RuntimeShader.
 * The mesh rolls 64 bands of PI / 65 from the fold. Its hinges lie on a cylinder that
 * starts half a band past the fold, and its last band, the flap, stays tilted at
 * 64 * PI / 65 instead of lying flat.
 */
internal object CylindricalCurlMath {
    const val ROLL = (64 * PI / 65).toFloat()
    val COS_ROLL = cos(ROLL)
    val SIN_ROLL = sin(ROLL)

    class Params {
        var origin = 0f
        var fold = 0f
        var nx = 1f
        var ny = 0f
        /** Rolled arc length: 64 bands. */
        var arcLen = 0f
        var radius = 0f
        /** Flat run past the fold before the cylinder: half a band. */
        var flat = 0f
    }

    /** Upper bound on the screen-space normal coordinate of any non-flat hit. */
    fun projectedRollLimit(w: Float, h: Float, c: Params): Float {
        val k = 2f / (7f * w)
        // The flap recedes from the final hinge for vd >= -1 (cos - vd*sin < 0).
        // Skip the optimization on exceptionally tall surfaces outside that bound.
        if (k * (w * 0.5f * c.nx + h * maxOf(0f, -c.ny)) >= 1f) return Float.MAX_VALUE
        // V points at (w/2, h), so vd = v - k*D, D = d0 - flat.
        // disc = r² - 2*r*v*D - (1-2*k*r)*D². Its positive root bounds
        // both cylinder hits and the flap hinge. Leave a pixel for rounding.
        val v = k * ((w * 0.5f - c.fold) * c.nx + h * 0.5f * c.ny - c.flat)
        val a = 1f - 2f * k * c.radius
        return c.flat + c.radius * (sqrt(v * v + a) - v) / a + 1f
    }

    /** Unmirrored pixel bounds. Outside these only the front (left) or base (right) is visible. */
    fun fillActiveBand(w: Float, h: Float, curl: Params, spread: Boolean, out: FloatArray) {
        fillActiveBand(w, h, 0f, h, curl, spread, out)
    }

    fun fillActiveBand(w: Float, h: Float, y0: Float, y1: Float, curl: Params, spread: Boolean, out: FloatArray) {
        val nx = curl.nx; val ny = curl.ny
        val slope = ny / nx
        val mid = w * 0.5f
        val k = 2f / (7f * w)
        val r = curl.radius
        if (spread && r < 0.0001f) {
            // The shader switches to a reflected flat leaf at zero radius.
            out[0] = 0f; out[1] = w
            return
        }

        // Invert P + z*V at screen row y. With F(y) the fold at that row,
        // x = F(y) + b/nx + kz/(1-kz) * (F(h) + b/nx - w/2).
        // On the cylinder flat <= b <= flat+r and 0 <= z <= 2r. Include
        // z=0 for the flat layer boundary and the stationary spine on spreads.
        val fold0 = curl.fold + (h * 0.5f - y0) * slope
        val fold1 = curl.fold + (h * 0.5f - y1) * slope
        val foldH = curl.fold - h * 0.5f * slope
        val start = curl.flat / nx
        val bulge = (curl.flat + r) / nx
        val depth = k * 2f * r
        val scale = depth / (1f - depth)
        var left = minOf(fold0, fold1) + start + minOf(0f, foldH + start - mid) * scale
        var right = maxOf(fold0, fold1) + bulge + maxOf(0f, foldH + bulge - mid) * scale
        if (spread) right = maxOf(right, curl.origin)

        // Project the planar flap, extending its plane over the AA-expanded leaf.
        // Its t=0 edge is already inside the cylinder bounds. The remaining extrema
        // are projected corners or intersections of projected edges with strip rows.
        val hinge = curl.flat + curl.arcLen
        val maxS = (w + 0.5f - curl.fold) * nx + (h + 1f) * 0.5f * abs(ny)
        if (maxS >= hinge) {
            val zEnd = r * (1f - COS_ROLL)
            val bEnd = curl.flat + r * SIN_ROLL
            var prevX = 0f; var prevY = 0f; var prevT = 0f
            for (i in 0..4) {
                val x = if (i == 1 || i == 2) w + 0.5f else curl.origin - 0.5f
                val y = if (i == 2 || i == 3) h + 0.5f else -0.5f
                val s = (x - curl.fold) * nx + (y - h * 0.5f) * ny
                val t = s - hinge
                val offset = s - (bEnd + t * COS_ROLL)
                val invW = 1f / (1f - k * (zEnd + t * SIN_ROLL))
                val sx = mid + (x - offset * nx - mid) * invW
                val sy = h + (y - offset * ny - h) * invW
                if (t >= 0f && sy >= y0 && sy <= y1) {
                    left = minOf(left, sx); right = maxOf(right, sx)
                }
                if (i > 0 && (t >= 0f || prevT >= 0f) && sy != prevY) {
                    val low = minOf(prevY, sy); val high = maxOf(prevY, sy)
                    for (edge in 0..1) {
                        val row = if (edge == 0) y0 else y1
                        if (row < low || row > high) continue
                        val u = (row - prevY) / (sy - prevY)
                        // The sign of t/w interpolates linearly in screen space.
                        if (prevT * (1f - u) + t * invW * u < 0f) continue
                        val cross = prevX + u * (sx - prevX)
                        left = minOf(left, cross); right = maxOf(right, cross)
                    }
                }
                prevX = sx; prevY = sy; prevT = t * invW
            }
        }
        // Guard float rounding and the GL mesh's discrete hinge approximation.
        out[1] = (right + 2f).coerceIn(0f, w)
        out[0] = (left - 2f).coerceIn(0f, out[1])
    }

    fun params(width: Float, pose: Float, grabY: Float, columns: Int = 1, out: Params = Params()): Params {
        val w = width.toDouble()
        val p = pose.coerceIn(0f, 1f).toDouble()
        val spread = columns >= 2
        val leaf = if (spread) w / 2.0 else w
        val origin = w - leaf
        val slope = (0.2 - 2.0 * (grabY - 0.5)) * (1.0 - p)
        val norm = hypot(1.0, slope)
        val bend = leaf * 0.7 * (if (spread) 1.0 - p * p else 1.0)
        val arcLen = bend / norm
        out.origin = origin.toFloat()
        out.fold = (origin + leaf - (leaf + bend) * p).toFloat()
        out.nx = (1.0 / norm).toFloat()
        out.ny = (slope / norm).toFloat()
        out.arcLen = arcLen.toFloat()
        out.radius = (arcLen / ROLL).toFloat()
        out.flat = (arcLen / 128).toFloat()
        return out
    }
}
