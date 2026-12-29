package com.readest.native_bridge

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.floor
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

    /**
     * Scratch space owned by one view. Prepare once per pose, then clip the same
     * projected leaf to each strip. No state is shared across views or frames.
     */
    class BandProjection {
        // Each pixel belongs to exactly one of three paints. Neighbouring
        // strips with the same integer bounds can share one Canvas draw, even
        // when the other two regions still have to be drawn separately.
        enum class Part { LEFT, RIGHT, CURL }
        private val parts = Part.values()
        private val band = FloatArray(2)
        private val leftEdges = IntArray(16)
        private val rightEdges = IntArray(leftEdges.size)

        inline fun forEachTile(w: Int, h: Int, curl: Params, spread: Boolean, rtl: Boolean,
                               draw: (Part, Int, Int, Int, Int) -> Unit) {
            prepare(w.toFloat(), h.toFloat(), curl, spread)
            val strips = if (abs(curl.ny) > 0.01f) leftEdges.size else 1
            for (i in 0 until strips) {
                fillActiveBand((i * h / strips).toFloat(), ((i + 1) * h / strips).toFloat(), band)
                leftEdges[i] = floor(if (rtl) w - band[1] else band[0]).toInt()
                rightEdges[i] = ceil(if (rtl) w - band[0] else band[1]).toInt()
            }
            // Batch by paint. The regions are disjoint, so order is immaterial.
            for (part in parts) {
                var start = 0
                while (start < strips) {
                    val x0 = when (part) {
                        Part.LEFT -> 0
                        Part.RIGHT -> rightEdges[start]
                        Part.CURL -> leftEdges[start]
                    }
                    val x1 = when (part) {
                        Part.LEFT -> leftEdges[start]
                        Part.RIGHT -> w
                        Part.CURL -> rightEdges[start]
                    }
                    var end = start + 1
                    while (end < strips &&
                        (part == Part.RIGHT || leftEdges[start] == leftEdges[end]) &&
                        (part == Part.LEFT || rightEdges[start] == rightEdges[end])) end++
                    val y0 = start * h / strips
                    val y1 = end * h / strips
                    if (x0 < x1 && y0 < y1) draw(part, x0, y0, x1, y1)
                    start = end
                }
            }
        }

        private class Corner {
            var x = 0f
            var y = 0f
            var onFlap = false
            var tOverW = 0f
        }

        private val corners = Array(4) { Corner() }
        private var width = 0f
        private var halfHeight = 0f
        private var fold = 0f
        private var slope = 0f
        private var start = 0f
        private var bulge = 0f
        private var leftShift = 0f
        private var rightShift = 0f
        private var spine = 0f
        private var flatSpread = false
        private var hasFlap = false

        fun prepare(w: Float, h: Float, curl: Params, spread: Boolean) {
            width = w
            val r = curl.radius
            // The shader switches to a reflected flat leaf at zero radius.
            flatSpread = spread && r < 0.0001f
            if (flatSpread) return

            halfHeight = h * 0.5f
            fold = curl.fold
            val nx = curl.nx; val ny = curl.ny
            slope = ny / nx
            val mid = w * 0.5f
            val k = 2f / (7f * w)
            // Invert P + z*V at screen row y. With F(y) the fold at that row,
            // x = F(y) + b/nx + kz/(1-kz) * (F(h) + b/nx - w/2).
            // On the cylinder flat <= b <= flat+r and 0 <= z <= 2r. Keep the
            // two additions separate to preserve strip rounding at pixel edges.
            val foldH = fold - halfHeight * slope
            start = curl.flat / nx
            bulge = (curl.flat + r) / nx
            val depth = k * 2f * r
            val scale = depth / (1f - depth)
            leftShift = minOf(0f, foldH + start - mid) * scale
            rightShift = maxOf(0f, foldH + bulge - mid) * scale
            spine = if (spread) curl.origin else Float.NEGATIVE_INFINITY

            // Extend the planar flap over the AA-expanded leaf.
            val hinge = curl.flat + curl.arcLen
            val maxS = (w + 0.5f - fold) * nx + (h + 1f) * 0.5f * abs(ny)
            hasFlap = maxS >= hinge
            if (!hasFlap) return

            val zEnd = r * (1f - COS_ROLL)
            val bEnd = curl.flat + r * SIN_ROLL
            for (i in 0..3) {
                val x = if (i == 1 || i == 2) w + 0.5f else curl.origin - 0.5f
                val y = if (i == 2 || i == 3) h + 0.5f else -0.5f
                val s = (x - fold) * nx + (y - halfHeight) * ny
                val t = s - hinge
                val offset = s - (bEnd + t * COS_ROLL)
                val invW = 1f / (1f - k * (zEnd + t * SIN_ROLL))
                val corner = corners[i]
                corner.x = mid + (x - offset * nx - mid) * invW
                corner.y = h + (y - offset * ny - h) * invW
                corner.onFlap = t >= 0f
                corner.tOverW = t * invW
            }
        }

        /** Unmirrored pixel bounds. Only the front (left) or base (right) is visible outside. */
        fun fillActiveBand(y0: Float, y1: Float, out: FloatArray) {
            if (flatSpread) {
                out[0] = 0f; out[1] = width
                return
            }
            val fold0 = fold + (halfHeight - y0) * slope
            val fold1 = fold + (halfHeight - y1) * slope
            var left = minOf(fold0, fold1) + start + leftShift
            var right = maxOf(maxOf(fold0, fold1) + bulge + rightShift, spine)

            // The t=0 edge is inside the cylinder bounds. The remaining extrema
            // are projected corners or intersections of projected edges with strip rows.
            if (hasFlap) {
                var prev = corners[3]
                for (corner in corners) {
                    if (corner.onFlap && corner.y >= y0 && corner.y <= y1) {
                        left = minOf(left, corner.x); right = maxOf(right, corner.x)
                    }
                    if ((corner.onFlap || prev.tOverW >= 0f) && corner.y != prev.y) {
                        val low = minOf(prev.y, corner.y); val high = maxOf(prev.y, corner.y)
                        for (edge in 0..1) {
                            val row = if (edge == 0) y0 else y1
                            if (row < low || row > high) continue
                            val u = (row - prev.y) / (corner.y - prev.y)
                            // The sign of t/w interpolates linearly in screen space.
                            if (prev.tOverW * (1f - u) + corner.tOverW * u < 0f) continue
                            val cross = prev.x + u * (corner.x - prev.x)
                            left = minOf(left, cross); right = maxOf(right, cross)
                        }
                    }
                    prev = corner
                }
            }
            // Guard float rounding and the GL mesh's discrete hinge approximation.
            out[1] = (right + 2f).coerceIn(0f, width)
            out[0] = (left - 2f).coerceIn(0f, out[1])
        }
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
