package com.readest.native_bridge

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class NativePaperHandoffTest {
    @Test fun onlyAFastAndDecisiveSwipeShortensTheSettlingTail() {
        assertEquals(165f, paperSwipeDuration(165f, 0.5f, 1.5f), 0f)
        assertEquals(165f, paperSwipeDuration(165f, 0.75f, 4f), 0f)
        assertEquals(165f, paperSwipeDuration(165f, 0.4f, -3f), 0f)
        assertEquals(85f, paperSwipeDuration(85f, 0.1f, 4f), 0f)
        assertEquals(95f, paperSwipeDuration(170f, 0.5f, 3f), 0f)
        assertEquals(95f, paperSwipeDuration(210f, 0.25f, 6f), 0f)
        assertEquals(130f, paperSwipeDuration(165f, 0.625f, 3f), 0f)
        assertEquals(130f, paperSwipeDuration(165f, 0.5f, 2.25f), 0f)
    }

    @Test fun aRapidRepeatCanSettleEarlierWithoutChangingAnIsolatedOrReversedSwipe() {
        val swipe = PaperSwipeWarmup()
        swipe.down(1000)
        assertEquals(95f, swipe.duration(170f, 0.4f, 3f), 0f)
        swipe.confirmed(1020)
        swipe.down(1430)
        assertEquals(60f, swipe.duration(170f, 0.4f, 3f), 0f)
        assertEquals(170f, swipe.duration(170f, 0.4f, -3f), 0f)
        assertEquals(170f, swipe.duration(170f, 0.75f, 4f), 0f)
        assertEquals(170f, swipe.duration(170f, 0.4f, 1.5f), 0f)
        assertEquals(60f, swipe.duration(85f, 0.4f, 3f), 0f)
        swipe.confirmed(1450)
        swipe.down(1910)
        assertEquals(77.5f, swipe.duration(170f, 0.4f, 3f), 0f)
        swipe.confirmed(1940)
        swipe.down(2510)
        assertEquals(95f, swipe.duration(170f, 0.4f, 3f), 0f)
    }

    @Test fun onlyAnUploadedSheetFromThisSettledTurnCanSurviveAnInterrupt() {
        val history = PaperCaptureHistory()
        val page = history.start(12, "page")
        page.copyTurn = 4
        page.uploadStarted = true
        assertFalse(history.canRetain(12, "page", 4))
        history.rememberUpload(page)
        assertFalse(history.canRetain(12, "other", 4))
        assertFalse(history.canRetain(12, "page", 5))
        assertTrue(history.canRetain(12, "page", 4))
        val replacement = history.start(13, "page")
        assertFalse(history.canRetain(12, "page", 4))
        history.rememberUpload(replacement)
        assertFalse(history.canRetain(13, "page", 4))
        history.clear()
        assertFalse(history.canRetain(12, "page", 4))
    }

    @Test fun aBriskReleaseAccountsForTheBridgeWaitWithoutSkippingTheCurve() {
        val lift = 1_000_000_000L
        assertEquals(0f, paperReleaseElapsed(0L, lift, 160f, 60f), 0f)
        assertEquals(0f, paperReleaseElapsed(lift, lift - 2_000_000L, 160f, 60f), 0f)
        assertEquals(0f, paperReleaseElapsed(lift, lift + 6_000_000L, 160f, 160f), 0f)
        assertEquals(6f, paperReleaseElapsed(lift, lift + 6_000_000L, 160f, 60f), 0f)
        assertEquals(1f, paperReleaseElapsed(lift, lift + 9_000_000L, 96f, 95f), 0f)
        assertEquals(12f, paperReleaseElapsed(lift, lift + 90_000_000L, 160f, 60f), 0f)
        assertEquals(16f, paperReleaseElapsed(lift, lift + 90_000_000L, 160f, 95f), 0f)
    }

    @Test fun aTapOrCancelledContactBreaksTheFastSequence() {
        val swipe = PaperSwipeWarmup()
        swipe.down(1000)
        swipe.confirmed(1010)
        swipe.down(1430)
        swipe.down(1560)
        assertEquals(95f, swipe.duration(170f, 0.4f, 3f), 0f)
        swipe.confirmed(1580)
        swipe.down(1900)
        swipe.cancel()
        assertEquals(95f, swipe.duration(170f, 0.4f, 3f), 0f)
    }

    @Test fun previewRequiresAFreshMatchingContactAndADecisiveHorizontalMove() {
        val swipe = PaperSwipeIntent()
        assertFalse(swipe.matches(500, 0f, 0f))
        swipe.down(1000, 1400f, 740f)
        assertTrue(swipe.matches(1015, 1400.2f, 739.9f))
        assertFalse(swipe.matches(1015, 1400f, 700f))
        assertFalse(swipe.matches(1081, 1400f, 740f))
        assertEquals(0, swipe.direction(1006, -3f, 0f))
        assertEquals(0, swipe.direction(1009, -14f, 1f))
        assertEquals(-1, swipe.direction(1012, -16f, 1f))
        swipe.cancel()
        assertFalse(swipe.matches(1015, 1400f, 740f))
        assertEquals(0, swipe.direction(1017, -30f, 0f))
    }

    @Test fun aDelayedDownNotificationCannotArmTheNextContactAtTheSamePoint() {
        val swipe = PaperSwipeIntent()
        swipe.down(90, 100f, 200f)
        swipe.down(130, 100f, 200f)
        assertFalse(swipe.matches(140, 100f, 200f, 90))
        assertFalse(swipe.matches(140, 100f, 220f, 130))
        assertTrue(swipe.matches(140, 100f, 200f, 130))
        swipe.cancel()
        assertFalse(swipe.matches(141, 100f, 200f, 130))
    }

    @Test fun previewCannotStealVerticalDragsOrTurnAfterAHold() {
        val swipe = PaperSwipeIntent()
        swipe.down(1000, 55f, 30f)
        assertEquals(0, swipe.direction(1005, 1f, -10f))
        assertEquals(0, swipe.direction(1010, 120f, 0f))
        swipe.down(2000, 60f, 70f)
        assertEquals(0, swipe.direction(2320, -33f, 0f))
        swipe.down(3000, 60f, 70f)
        assertEquals(0, swipe.direction(3005, 24f, 20f))
        assertEquals(1, swipe.direction(3010, 40f, 6f))
    }

    @Test fun aConfirmedCurlMayWarmOnlyTheVeryNextContactInTheSameBurst() {
        val swipe = PaperSwipeWarmup()
        assertFalse(swipe.down(1000, ready = true))
        swipe.confirmed(1020)
        assertTrue(swipe.down(1700, ready = true))
        assertFalse(swipe.claim(1704))
        assertFalse(swipe.move(1720, -25f, 0f))
        assertFalse(swipe.down(2200, ready = true))
        swipe.confirmed(2300)
        assertFalse(swipe.down(2800, ready = false))
        assertFalse(swipe.down(2900, ready = true))
        swipe.confirmed(2950)
        assertFalse(swipe.down(5000, ready = true))
        assertTrue(swipe.move(5015, 40f, 0f))
    }

    @Test fun aPreviewOfferAndTheFirstMoveShareTheSameWarmupBudget() {
        val swipe = PaperSwipeWarmup()
        assertFalse(swipe.claim(42))
        swipe.down(1000)
        assertTrue(swipe.claim(1005))
        assertFalse(swipe.move(1018, 65f, 8f))
        swipe.down(1150)
        assertFalse(swipe.claim(1155))
        swipe.down(1450)
        assertTrue(swipe.move(1465, 25f, 0f))
        assertFalse(swipe.claim(1470))
        swipe.down(1900)
        assertFalse(swipe.claim(2001))
    }

    @Test fun withoutAnOfferOnlyAHorizontalSwipeCanPrimeTheFirstFrameAndOnlyOnce() {
        val swipe = PaperSwipeWarmup()
        swipe.down(1000)
        assertFalse(swipe.move(1004, 2f, 0f))
        assertFalse(swipe.move(1008, 8f, 20f))
        assertTrue(swipe.move(1014, -25f, 2f))
        assertFalse(swipe.move(1019, -55f, 2f))
        swipe.down(1150)
        assertFalse(swipe.move(1160, 35f, 0f))
        swipe.down(1700)
        assertFalse(swipe.move(2150, 80f, 2f))
        swipe.down(2500)
        assertTrue(swipe.move(2510, 40f, -4f))
        swipe.down(3000)
        swipe.cancel()
        assertFalse(swipe.move(3010, 30f, 2f))
    }

    @Test fun stoppingRecyclesOnlyIdlePixelsAndRejectsLateReturnsUntilRestart() {
        val recycled = mutableListOf<String>()
        val pool = PaperStagingPool<String> { recycled.add(it) }
        pool.release("idle") { true }
        pool.release("upload") { true }
        val uploading = pool.idle.removeLast()

        pool.setActivityStopped(true)
        pool.setActivityStopped(true)
        assertEquals(listOf("idle"), recycled)
        assertTrue(pool.idle.isEmpty())
        pool.release(uploading) { true }
        assertEquals(listOf("idle", "upload"), recycled)
        assertTrue(pool.idle.isEmpty())

        pool.setActivityStopped(false)
        pool.release("next") { true }
        assertEquals("next", pool.idle.single())
    }

    @Test fun restartStillRejectsStaleOrExcessPixels() {
        val recycled = mutableListOf<String>()
        val pool = PaperStagingPool<String> { recycled.add(it) }
        pool.setActivityStopped(true)
        pool.release("late capture") { true }
        pool.setActivityStopped(false)
        pool.release("old size") { false }
        pool.release("one") { true }
        pool.release("two") { true }
        pool.release("overflow") { true }
        assertEquals(listOf("one", "two"), pool.idle.toList())
        assertEquals(listOf("late capture", "old size", "overflow"), recycled)
    }

    @Test fun retainsOnlyRecentUploadsAndNeverExpiresAnInFlightCapture() {
        val history = PaperCaptureHistory()
        val pending = history.start(0, "pending")
        val pages = (1..1000).map { id ->
            history.start(id, "page-$id").also { history.rememberUpload(it) }
        }
        assertTrue(history.isLatest(pending))
        assertEquals(32, pages.count { history.isLatest(it) })
        assertEquals(32, pages.count { history[it.id] != null })
        assertEquals(pages.last(), history[1000])
        history.forget(pending)
        assertFalse(history.isLatest(pending))
    }

    @Test fun lateAbortAndUploadCannotRemoveOrReviveAReplacement() {
        val history = PaperCaptureHistory()
        val old = history.start(1, "page")
        history.rememberUpload(old)
        val next = history.start(2, "page")
        history.forget(old)
        history.rememberUpload(old)
        assertTrue(history.isLatest(next))
        assertFalse(history.isLatest(old))
        assertEquals(null, history[1])
        history.clear()
        val newOwner = history.start(2, "page")
        history.forget(next)
        assertTrue(history.isLatest(newOwner))
        assertEquals(newOwner, history[2])
    }

    @Test fun onlyTheRuntimeSheetIsFullyTransparentAtRest() {
        assertEquals(0f, idlePaperAlpha(usesRuntimeShader = true), 0f)
        assertEquals(0.004f, idlePaperAlpha(usesRuntimeShader = false), 0f)
    }

    @Test fun watchdogWaitsForAllOwnersToRelease() {
        for (mask in 0..15) {
            assertEquals(mask == 0, coverWatchdogReady(mask and 1 != 0, mask and 2 != 0,
                mask and 4 != 0, mask and 8 != 0))
        }
    }

    @Test fun staleIdleOrFinishOnlyUncoversAnIdleScene() {
        assertTrue(canLowerCover(false, false))
        assertFalse(canLowerCover(true, false))
        assertFalse(canLowerCover(false, true))
        assertTrue(canLowerCover(true, false, sameIdleTurn = true))
    }

    @Test fun commitAndFallbackShareOneCompletionEvenOnReentry() {
        val events = mutableListOf<String>()
        lateinit var gate: PaperPresentation
        gate = PaperPresentation({ events.add("cleanup") }) {
            events.add("present")
            gate.run()
        }
        gate.run()
        gate.run()
        assertEquals(listOf("cleanup", "present"), events)
    }

    @Test fun abortCancelsBothPresentationCallbacks() {
        var removed = 0
        val gate = PaperPresentation({ removed++ }) { error("late presentation") }
        gate.cancel()
        gate.run()
        gate.cancel()
        assertEquals(1, removed)
    }
}
