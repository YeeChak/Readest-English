package com.readest.native_bridge

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * The RuntimeShader curl must draw what the GL surface draws. The oracle rasterizes
 * [NativePaperMesh]'s triangles as NativePaperView does (VERTEX's perspective,
 * perspective-correct attributes, nearest triangle wins); [shaderSample] is
 * CURL_SHADER's per-pixel inverse over [CylindricalCurlMath.params].
 */
class CylindricalCurlParityTest {
    /** Texture position (px), fold shade, and whether the page's back shows. */
    private class Hit(val x: Double, val y: Double, val shade: Double, val back: Boolean, val flat: Boolean = false)

    private fun shaderSample(w: Double, h: Double, c: CylindricalCurlMath.Params, mirrored: Boolean, fx: Double, fy: Double, spread: Boolean, includeEdgeMargin: Boolean = false): Hit? {
        val origin = c.origin.toDouble()
        val r = c.radius.toDouble(); val flat = c.flat.toDouble(); val arcLen = c.arcLen.toDouble()
        val nx = c.nx.toDouble(); val ny = c.ny.toDouble(); val roll = CylindricalCurlMath.ROLL.toDouble()
        val px = if (mirrored) w - fx else fx
        val k = 2.0 / (7.0 * w)
        val vx = k * (w / 2 - px); val vy = k * (h - fy)
        val d0 = (px - c.fold) * nx + (fy - h / 2) * ny
        val vd = vx * nx + vy * ny
        val pad = if (includeEdgeMargin) 0.5 else 0.0
        fun at(z: Double, s: Double, back: Boolean): Hit? {
            val d = d0 + z * vd
            val qx = px + z * vx + nx * (s - d); val qy = fy + z * vy + ny * (s - d)
            if (qx <= origin - pad || qx >= w + pad || qy <= -pad || qy >= h + pad) return null
            val shade = max(0.0, 0.25 - abs(0.25 - min(s / arcLen, 1.0) * 0.5))
            if (spread && back) return Hit(if (mirrored) qx else w - qx, qy, shade, true)
            return Hit(if (mirrored) w - qx else qx, qy, shade, back)
        }
        val cs = cos(roll); val sn = sin(roll); val zEnd = r * (1 - cs)
        val t = (d0 + zEnd * vd - (flat + r * sn)) / (cs - sn * vd)
        if (t >= 0) at(zEnd + t * sn, flat + arcLen + t, true)?.let { return it }
        val d = d0 - flat; val a = 1 + vd * vd; val b = r - d * vd; val disc = b * b - a * d * d
        if (disc >= 0) {
            val root = sqrt(disc)
            for (i in 0..1) {
                val back = i == 0
                val z = (if (back) b + root else b - root) / a
                val phi = atan2(d + z * vd, r - z)
                if (phi in 0.0..roll) at(z, flat + r * phi, back)?.let { return it }
            }
        }
        return if ((spread && px <= origin) || (px >= origin && d0 <= flat)) {
            Hit(fx, fy, 0.0, false, flat = true)
        } else null
    }

    private fun meshSample(v: FloatArray, count: Int, w: Double, h: Double, fx: Double, fy: Double, spread: Boolean): Hit? {
        var best: Hit? = null
        var bestZ = -1.0
        val sx = DoubleArray(3); val sy = DoubleArray(3); val iw = DoubleArray(3)
        for (t in 0 until count / 3) {
            val base = t * 18
            for (i in 0..2) {
                val o = base + i * 6
                val depth = 2.0 * v[o + 4] / (7.0 * w)
                sx[i] = w / 2 + (v[o + 2] - w / 2) / (1 - depth)
                sy[i] = (v[o + 3] - depth * h) / (1 - depth)
                iw[i] = 1 / (1 - depth)
            }
            if (fx < minOf(sx[0], sx[1], sx[2]) || fx > maxOf(sx[0], sx[1], sx[2]) ||
                fy < minOf(sy[0], sy[1], sy[2]) || fy > maxOf(sy[0], sy[1], sy[2])) continue
            val area = (sx[1] - sx[0]) * (sy[2] - sy[0]) - (sy[1] - sy[0]) * (sx[2] - sx[0])
            if (abs(area) < 1e-9) continue
            val l1 = ((fx - sx[0]) * (sy[2] - sy[0]) - (fy - sy[0]) * (sx[2] - sx[0])) / area
            val l2 = ((sx[1] - sx[0]) * (fy - sy[0]) - (sy[1] - sy[0]) * (fx - sx[0])) / area
            val l0 = 1 - l1 - l2
            if (l0 < 0 || l1 < 0 || l2 < 0) continue
            val a0 = l0 * iw[0]; val a1 = l1 * iw[1]; val a2 = l2 * iw[2]; val sum = a0 + a1 + a2
            fun attr(k: Int) = (a0 * v[base + k] + a1 * v[base + 6 + k] + a2 * v[base + 12 + k]) / sum
            val z = attr(4)
            if (z > bestZ) {
                val raw = attr(5)
                val back = raw >= 0.5
                val u = if (spread && back) 1.0 - attr(0) else attr(0)
                best = Hit(u * w, attr(1) * h, if (back) raw - 1 else raw, back)
                bestZ = z
            }
        }
        return best
    }

    @Test
    fun flatShortcutRejectsOnlyRaysWithNeitherFlapNorCylinder() {
        var skipped = 0
        for ((w, h) in listOf(2800f to 1752f, 1752f to 2800f, 360f to 840f, 100f to 1600f)) {
            val k = 2f / (7f * w)
            for (columns in 1..2) for (pose in 0..40) for (grab in 0..20) {
                val c = CylindricalCurlMath.params(w, pose / 40f, grab / 20f, columns)
                if (columns == 2 && c.radius < 0.0001f) continue
                val limit = CylindricalCurlMath.projectedRollLimit(w, h, c)
                val zEnd = c.radius * (1f - CylindricalCurlMath.COS_ROLL)
                val rollX = c.flat + c.radius * CylindricalCurlMath.SIN_ROLL
                for (row in 0..16) for (col in 0..32) for (rtl in listOf(false, true)) {
                    val y = 0.5f + (h - 1f) * row / 16f
                    val fx = 0.5f + (w - 1f) * col / 32f
                    val x = if (rtl) w - fx else fx
                    val d0 = (x - c.fold) * c.nx + (y - h * 0.5f) * c.ny
                    if (d0 <= limit) continue
                    val vd = k * (w * 0.5f - x) * c.nx + k * (h - y) * c.ny
                    val t = (d0 + zEnd * vd - rollX) / (CylindricalCurlMath.COS_ROLL - CylindricalCurlMath.SIN_ROLL * vd)
                    val d = d0 - c.flat
                    val b = c.radius - d * vd
                    assertTrue(t < 0f && b * b - (1f + vd * vd) * d * d < 0f)
                    skipped++
                }
            }
        }
        assertTrue(skipped > 0)
    }

    @Test
    fun activeBandContainsTheEntireTurn() {
        val mesh = NativePaperMesh()
        val band = FloatArray(2)
        val poses = floatArrayOf(0.02f, 0.1f, 0.25f, 0.5f, 0.75f, 0.9f, 0.98f)
        val grabs = floatArrayOf(0f, 0.05f, 0.1f, 0.5f, 0.9f, 0.95f, 1f)
        for ((w, h) in listOf(220 to 352, 280 to 175, 1752 to 2800, 2800 to 1752)) {
            val wf = w.toFloat(); val hf = h.toFloat()
            for (columns in 1..2) {
                val spread = columns == 2
                var fullArea = 0L
                var stripArea = 0L
                var spreadArea = 0L
                for (mirrored in listOf(false, true)) for (pose in poses) for (grab in grabs) {
                    val c = CylindricalCurlMath.params(wf, pose, grab, columns)
                    CylindricalCurlMath.fillActiveBand(wf, hf, c, spread, band)
                    val fullWidth = kotlin.math.ceil(band[1]).toInt() - kotlin.math.floor(band[0]).toInt()
                    val tilted = grab == 0.1f || grab == 0.9f
                    if (tilted) fullArea += fullWidth * h
                    val count = mesh.build(w, h, pose, grab, mirrored, columns)
                    val v = mesh.vertices
                    for (strip in 0 until 16) {
                        val top = strip * h / 16
                        val bottom = (strip + 1) * h / 16
                        CylindricalCurlMath.fillActiveBand(wf, hf, top.toFloat(), bottom.toFloat(), c, spread, band)
                        val (left, right) = band
                        val where = "${w}x$h columns=$columns mirrored=$mirrored pose=$pose grab=$grab strip=$strip band=[$left, $right]"
                        assertTrue(where, left >= 0 && left <= right && right <= w)
                        val width = kotlin.math.ceil(right).toInt() - kotlin.math.floor(left).toInt()
                        assertTrue(where, width <= fullWidth)
                        if (tilted) stripArea += width * (bottom - top)
                        spreadArea += width * (bottom - top)

                        for (i in 0 until count * 6 step 6) {
                            if (v[i + 4] == 0f) continue
                            val depth = 2.0 * v[i + 4] / (7.0 * w)
                            val y = (v[i + 3] - depth * h) / (1 - depth)
                            val x = w / 2.0 + (v[i + 2] - w / 2.0) / (1 - depth)
                            val px = if (mirrored) w - x else x
                            if (y in top.toDouble()..bottom.toDouble() && px in 0.0..w.toDouble()) {
                                assertTrue("mesh hit at ($px, $y) $where", px >= left && px <= right)
                            }
                        }

                        // Check even the fractional AA fringe, before outward rounding to device pixels.
                        for (x in 0 until w) {
                            val fx = x + 0.5
                            val px = if (mirrored) w - fx else fx
                            if (px >= left && px <= right) continue
                            for (y in top until bottom) {
                                val hit = shaderSample(w.toDouble(), h.toDouble(), c, mirrored, fx, y + 0.5, spread, includeEdgeMargin = true)
                                if (if (px < left) hit?.flat != true else hit != null) {
                                    throw AssertionError("wrong flat layer at ($px, ${y + 0.5}) $where")
                                }
                            }
                        }
                    }
                }
                val pixels = 2.0 * poses.size * w * h
                val full = fullArea / (pixels * 2)
                val strips = stripArea / (pixels * 2)
                println("${w}x$h columns=$columns tilted full=$full strips=$strips")
                if (h > w) {
                    assertTrue("tilted portrait area $strips vs $full", strips < full && strips < 0.55)
                }
                if (spread) assertTrue("average spread area", spreadArea / (pixels * grabs.size) < 0.55)
            }
        }
    }

    @Test
    fun runtimeCurlDrawsWhatTheGlMeshDraws() {
        compareCurl(1264.0, 2780.0, 1, floatArrayOf(0.05f, 0.2f, 0.45f, 0.7f, 0.9f))
    }

    @Test
    fun runtimeSpreadCurlDrawsWhatTheGlMeshDraws() {
        compareCurl(2800.0, 1752.0, 2, floatArrayOf(0.05f, 0.25f, 0.5f, 0.75f, 0.95f))
    }

    private fun compareCurl(w: Double, h: Double, columns: Int, poses: FloatArray) {
        val mesh = NativePaperMesh()
        val spread = columns >= 2
        var stationary = 0
        var compared = 0
        var outline = 0
        var flap = 0; var backRoll = 0; var frontRoll = 0
        for (mirrored in listOf(false, true)) for (pose in poses) for (grabY in floatArrayOf(0.1f, 0.5f, 0.9f)) {
            val count = mesh.build(w.toInt(), h.toInt(), pose, grabY, mirrored, columns)
            val c = CylindricalCurlMath.params(w.toFloat(), pose, grabY, columns)
            fun shader(x: Double, y: Double) = shaderSample(w, h, c, mirrored, x, y, spread)
            var fy = 6.5
            while (fy < h) {
                var fx = 6.5
                while (fx < w) {
                    val gl = meshSample(mesh.vertices, count, w, h, fx, fy, spread)
                    val rt = shader(fx, fy)
                    // Both pixel samplers place an outline (page edge, roll silhouette, layer
                    // boundary) differently by up to a few pixels; compare only away from one.
                    val near = listOf(fx - 3 to fy, fx + 3 to fy, fx to fy - 3, fx to fy + 3).any { (x, y) ->
                        val n = shader(x, y)
                        (n == null) != (rt == null) || (n != null && rt != null && (n.back != rt.back || hypot(n.x - rt.x, n.y - rt.y) > 12))
                    }
                    if (near) outline++
                    else {
                        val where = "at ($fx, $fy) pose=$pose grabY=$grabY mirrored=$mirrored"
                        assertEquals("sheet covers the pixel $where", gl != null, rt != null)
                        if (gl != null && rt != null) {
                            val error = hypot(gl.x - rt.x, gl.y - rt.y)
                            assertTrue("texture position off by $error px $where", error < 0.5)
                            assertEquals("back face $where", gl.back, rt.back)
                            assertEquals("fold shade $where", gl.shade, rt.shade, 0.01)
                            compared++
                            when {
                                rt.back && rt.shade == 0.0 -> flap++
                                rt.back -> backRoll++
                                rt.shade > 0.0 -> frontRoll++
                                spread && (if (mirrored) w - fx else fx) < w / 2 -> stationary++
                            }
                        }
                    }
                    fx += 12
                }
                fy += 12
            }
        }
        assertTrue("outline pixels stay a small share ($outline of ${compared + outline})", outline < (compared + outline) / 20)
        assertTrue("the flap was compared ($flap)", flap > 1000)
        assertTrue("the roll's back was compared ($backRoll)", backRoll > 1000)
        assertTrue("the roll's front was compared ($frontRoll)", frontRoll > 1000)
        if (spread) assertTrue("the stationary column was compared ($stationary)", stationary > 1000)
    }
}
