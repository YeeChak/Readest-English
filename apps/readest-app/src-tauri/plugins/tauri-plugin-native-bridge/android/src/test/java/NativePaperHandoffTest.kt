package com.readest.native_bridge

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class NativePaperHandoffTest {
    @Test fun portraitStripsIncludeSparseTextAndRespectTheSameReadBudget() {
        for ((w, h) in listOf(1024 to 1025, 1752 to 2800, 2800 to 1752)) {
            var pixels = 0
            var top = false
            var bottom = false
            forEachPaperStrip(w, h) { x, y, width, height ->
                assertTrue(x >= 0 && x + width <= w && y >= 90 && y + height <= h - 90)
                assertEquals(512, width * height)
                pixels += width * height
                if (x >= w / 2 && y <= h / 8 && y + height > h / 8) top = true
                if (x <= w / 2 && y <= h * 7 / 8 && y + height > h * 7 / 8) bottom = true
            }
            assertEquals(24 * 1024, pixels * 4)
            assertEquals(h > w, top)
            assertEquals(h > w, bottom)
        }
    }

    @Test fun idleReplacementCannotChooseAnUnrelatedEvictionOrTakeTheVisibleSheet() {
        val full = setOf("old", "previous", "current", "next", "other")
        assertTrue(canAdmitIdlePage(full, 5, "old", "current", "next"))
        for (invalid in listOf("", "missing", "current", "next"))
            assertFalse(canAdmitIdlePage(full, 5, invalid, "current", "next"))
        assertTrue(canAdmitIdlePage(full - "old", 5, "", "current", "next"))
        assertFalse(canAdmitIdlePage(setOf("current", "next"), 3, "", "current", "next"))
    }

    @Test fun projectedLayoutRequiresRoomForBothStripsAndSupportsPortraitCurl() {
        assertTrue(canProjectPage(2, 2800, 1752))
        assertTrue(canProjectPage(1, 1752, 2800))
        assertTrue(canProjectPage(1, 1024, 1700))
        assertFalse(canProjectPage(1, 1023, 1700))
        assertFalse(canProjectPage(1, 1752, 2800, flip = true))
        assertFalse(canProjectPage(1, 2800, 1752))
        assertFalse(canProjectPage(2, 1752, 2800))
        assertFalse(canProjectPage(3, 2800, 1752))
    }

    @Test fun projectedBufferMustDifferFromBothVisibleSheets() {
        val history = PaperCaptureHistory()
        val current = history.start(1, "a").apply { spreadSample = 11 }
        val destination = history.start(2, "b").apply { spreadSample = 22 }
        history.rememberUpload(current)
        history.rememberUpload(destination)
        val next = history.start(3, "c")
        assertFalse(history.distinctSpread(next, "a", "b"))
        next.spreadSample = 11
        assertFalse(history.distinctSpread(next, "a", "b"))
        next.spreadSample = 22
        assertFalse(history.distinctSpread(next, "a", "b"))
        next.spreadSample = 33
        assertTrue(history.distinctSpread(next, "a", "b"))
        history.forget(current)
        assertFalse(history.distinctSpread(next, "a", "b"))
        history.clear()
        assertFalse(history.distinctSpread(next, "a", "b"))
    }

    @Test fun idleCaptureRejectsTheLastBufferFromTheOppositeDirection() {
        val history = PaperCaptureHistory()
        listOf("current", "next", "previous").forEachIndexed { i, key ->
            history.rememberUpload(history.start(i + 1, key).apply { spreadSample = i })
        }
        val ahead = history.start(4, "ahead").apply { spreadSample = 2 }
        assertFalse(history.distinctSpread(ahead, "current", "next"))
        ahead.spreadSample = 3
        assertTrue(history.distinctSpread(ahead, "current", "next"))
        history.rememberUpload(ahead)
        val behind = history.start(5, "behind").apply { spreadSample = 3 }
        assertFalse(history.distinctSpread(behind, "current", "previous"))
    }

    @Test fun stageSpreadsOnlyDuringConfirmedFastRepeats() {
        val swipe = PaperSwipeWarmup()
        swipe.down(1000L)
        assertFalse(swipe.isFastRepeat)
        swipe.down(1200L)
        assertFalse(swipe.isFastRepeat)
        swipe.confirmed(1250L)
        swipe.down(1500L)
        assertTrue(swipe.isFastRepeat)
        swipe.confirmed(1520L)
        swipe.down(1930L)
        assertFalse(swipe.isFastRepeat)
        swipe.confirmed(1950L)
        swipe.down(2200L)
        swipe.cancel()
        assertFalse(swipe.isFastRepeat)
    }

    @Test fun displayWakeLeavesTheSecondRefreshFreeForPageDrawing() {
        val changes = mutableListOf<Boolean>()
        val frames = mutableListOf<Runnable>()
        val after = mutableListOf<Runnable>()
        val wake = PaperDisplayPulse({ frames.add(it) }, { after.add(it) },
            { frames.remove(it); after.remove(it) }) { changes.add(it) }
        assertTrue(wake.begin(1000, 1001))
        frames.removeAt(0).run()
        assertEquals(listOf(true), changes)
        assertTrue(after.isEmpty())
        frames.removeAt(0).run()
        assertTrue(frames.isEmpty())
        assertEquals(listOf(true), changes)
        assertFalse(wake.begin(1400, 1400))
        after.removeAt(0).run()
        assertEquals(listOf(true, false), changes)
        assertTrue(wake.begin(1400, 1401))
        wake.end()
        assertTrue(frames.isEmpty())
        assertEquals(listOf(true, false, true, false), changes)
    }

    @Test fun cancellingAQueuedHideAndClosingAWindowAreIdempotent() {
        val tasks = mutableListOf<Runnable>()
        val changes = mutableListOf<Boolean>()
        val wake = PaperDisplayPulse({ tasks.add(it) }, { tasks.add(it) },
            { tasks.remove(it) }) { changes.add(it) }
        repeat(2) { i ->
            val down = 1000L + 500L * i
            assertTrue(wake.begin(down, down))
            repeat(2) { tasks.removeAt(0).run() }
            val hide = tasks.single()
            if (i == 0) wake.end() else wake.close()
            assertTrue(tasks.isEmpty())
            hide.run()
        }
        assertFalse(wake.begin(2000, 2000))
        assertEquals(listOf(true, false, true, false), changes)
    }

    @Test fun rejectedPostStillHidesTheLayerAndAllowsTheNextSwipe() {
        val changes = mutableListOf<Boolean>()
        val wake = PaperDisplayPulse({}, { false }, {}) { changes.add(it) }
        assertTrue(wake.begin(1000, 1000))
        repeat(2) { wake.run() }
        assertTrue(wake.begin(1300, 1300))
        wake.close()
        assertEquals(listOf(true, false, true, false), changes)
    }

    @Test fun displayWakeIgnoresStaleAndRepeatedContacts() {
        val changes = mutableListOf<Boolean>()
        val wake = PaperDisplayPulse({}, { false }, {}) { changes.add(it) }
        assertFalse(wake.begin(1000, 1030))
        assertTrue(wake.begin(1100, 1101))
        assertFalse(wake.begin(1101, 1101))
        wake.end()
        wake.end()
        assertFalse(wake.begin(1220, 1221))
        assertTrue(wake.begin(1450, 1451))
        wake.end()
        assertEquals(listOf(true, false, true, false), changes)
    }

    @Test fun aDisplayWakeCannotOutliveACancelOrDetach() {
        val changes = mutableListOf<Boolean>()
        val wake = PaperDisplayPulse({}, { false }, {}) { changes.add(it) }
        assertTrue(wake.begin(300, 300))
        wake.close()
        assertFalse(wake.begin(900, 900))
        wake.run()
        assertEquals(listOf(true, false), changes)
    }

    @Test fun aLostWindowDoesNotScheduleDisplayCallbacks() {
        val wake = PaperDisplayPulse({ error("posted after loss") }, { false }, {}) { false }
        assertFalse(wake.begin(1000, 1000))
        wake.close()
    }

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

    @Test fun veryFastLandscapeTurnsLeaveTimeForTheCopyWithoutCuttingTheReleaseShortAtLowRefresh() {
        val swipe = PaperSwipeWarmup()
        swipe.down(1000)
        fun tail(hz: Float) = swipe.duration(170f, 0.4f, 3f, hz)
        assertEquals(95f, tail(120f), 0f)
        swipe.confirmed(1020)
        swipe.down(1310)
        assertEquals(5000f / 120f, tail(120f), 0.001f)
        assertEquals(5000f / 90f, tail(90f), 0.001f)
        assertEquals(40f, tail(144f), 0f)
        assertEquals(60f, tail(60f), 0f)
        assertEquals(60f, tail(0f), 0f)
        assertEquals(170f, swipe.duration(170f, 0.4f, -3f, 120f), 0f)
        assertEquals(170f, swipe.duration(170f, 0.75f, 3f, 120f), 0f)
        assertEquals(170f, swipe.duration(170f, 0.4f, 1f, 120f), 0f)
        swipe.confirmed(1330)
        swipe.down(1700)
        assertEquals((60f + 5000f / 120f) / 2f, tail(120f), 0.001f)
        swipe.confirmed(1720)
        swipe.down(2130)
        assertEquals(60f, tail(120f), 0f)
        swipe.cancel()
        assertEquals(95f, tail(120f), 0f)
    }

    @Test fun aLatePageKeepsAVisibleReleaseWithoutBlockingTheFollowingFastSwipe() {
        val swipe = PaperSwipeWarmup()
        fun tail(hz: Float = 120f, speed: Float = 3f, remaining: Float = 0.5f) =
            swipe.duration(160f, remaining, speed, hz, buffered = true)
        swipe.down(1000)
        assertEquals(160f, tail(), 0f)
        swipe.confirmed(1040)
        swipe.down(1290)
        assertEquals(60f, tail(), 0f)
        assertEquals(60f, tail(90f), 0f)
        assertEquals(160f, tail(60f), 0f)
        assertEquals(160f, tail(0f), 0f)
        assertEquals(160f, tail(speed = -3f), 0f)
        assertEquals(160f, tail(speed = 1f), 0f)
        assertEquals(160f, tail(remaining = 0.8f), 0f)
        swipe.confirmed(1360)
        swipe.down(1770)
        assertEquals(110f, tail(), 0f)
        swipe.confirmed(1800)
        swipe.down(2300)
        assertEquals(160f, tail(), 0f)
    }

    @Test fun aCommittedLateCurlStillCountsWhenTheNextPressArrives() {
        val swipe = PaperSwipeWarmup()
        swipe.down(1000)
        swipe.lift(1153, -1440f, 2f)
        swipe.confirmBuffered(leftward = true)
        assertFalse(swipe.isFastRepeat)
        swipe.down(1227)
        assertTrue(swipe.isFastRepeat)
        assertEquals(60f, swipe.duration(160f, 0.5f, 3f, 120f, buffered = true), 0f)
        swipe.lift(1396, 1440f, 0f)
        swipe.confirmBuffered(leftward = false)
        swipe.down(1472)
        assertTrue(swipe.isFastRepeat)
        swipe.down(1753)
        assertFalse(swipe.isFastRepeat)
    }

    @Test fun aLateCommitCannotReuseACancelledReversedOrSupersededContact() {
        val swipe = PaperSwipeWarmup()
        swipe.down(1000)
        swipe.cancel()
        swipe.lift(1165, -400f, 0f)
        swipe.confirmBuffered(true)
        assertFalse(swipe.down(1280, ready = true))
        swipe.lift(1440, 400f, 0f)
        swipe.confirmBuffered(true)
        assertFalse(swipe.down(1560, ready = true))
        swipe.lift(1720, -50f, 120f)
        swipe.confirmBuffered(true)
        assertFalse(swipe.down(1840, ready = true))
        swipe.lift(2000, -400f, 0f)
        assertFalse(swipe.down(2120, ready = true))
        swipe.confirmBuffered(true)
        assertFalse(swipe.down(2400, ready = true))
        assertFalse(swipe.isFastRepeat)
    }

    @Test fun aPendingCopyCanOnlySurviveOnTheSameSettledPageAndWindowDraw() {
        val history = PaperCaptureHistory()
        val page = history.start(12, "page")
        page.copyTurn = 4
        assertFalse(history.canRetain(12, "page", 4, 0L))
        page.copyDraw = 101L
        assertTrue(history.canRetain(12, "page", 4, 101L))
        assertFalse(history.canRetain(12, "other", 4, 101L))
        assertFalse(history.canRetain(12, "page", 5, 101L))
        assertFalse(history.canRetain(12, "page", 4, 109L))
        assertFalse(page.sameDraw(109L))
        assertFalse(page.sameDraw(0L))
        val newer = history.start(13, "page")
        newer.copyDraw = 101L
        assertFalse(history.canRetain(12, "page", 4, 101L))
        assertFalse(history.canRetain(13, "page", 4, 101L))
        newer.copyTurn = 4
        history.clear()
        assertFalse(history.canRetain(13, "page", 4, 101L))
    }

    @Test fun alreadyCopiedPixelsCanFinishUploadingEvenAfterTheWindowRedraws() {
        val history = PaperCaptureHistory()
        val page = history.start(12, "page")
        page.copyTurn = 4
        assertFalse(history.canRetain(12, "page", 4))
        page.uploadStarted = true
        assertTrue(history.canRetain(12, "page", 4, 109L))
        assertTrue(history.canRetain(12, "page", 4))
        assertFalse(history.canRetain(12, "other", 4))
        assertFalse(history.canRetain(12, "page", 5))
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

    @Test fun anInterruptedUploadCannotDisplaceItsReplacementOrSurviveInvalidation() {
        val history = PaperCaptureHistory()
        val old = history.start(1, "page")
        old.copyTurn = 8
        old.uploadStarted = true
        val new = history.start(2, "page")
        new.uploadStarted = true
        assertFalse(history.canRetain(1, "page", 8))
        assertFalse(history.canRetain(2, "page", 8))
        new.copyTurn = 8
        history.rememberUpload(old)
        assertTrue(history.canRetain(2, "page", 8))
        history.forget(new)
        assertFalse(history.canRetain(2, "page", 8))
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

    @Test fun aLatePreviewDoesNotOutliveTheContactWhileBeingDecoded() {
        val swipe = PaperSwipeIntent()
        swipe.down(1000, 44f, 60f)
        var time = 1079L
        assertFalse(swipe.offer({ time }, {
            time = 1081
            NativePaperArgs().apply { screenX = 44f; screenY = 60f }
        }) { true })
        assertEquals(null, swipe.offered)
    }

    @Test fun onlyTheFirstValidPreviewForALiveContactIsDecodedAndAccepted() {
        val swipe = PaperSwipeIntent()
        val hint = NativePaperArgs().apply { screenX = 44f; screenY = 60f }
        fun unexpected(): NativePaperArgs = error("unneeded preview decoded")
        fun offer(time: Long, read: () -> NativePaperArgs?) = swipe.offer({ time }, read) { it.key == "a" }
        assertFalse(offer(900, ::unexpected))
        swipe.down(1000, 44f, 60f)
        assertFalse(offer(1001) { null })
        assertFalse(offer(1002) { hint })
        hint.key = "a"
        hint.downTime = 999
        assertFalse(offer(1003) { hint })
        hint.downTime = null // The ordinary DOM fallback is still eligible.
        assertTrue(offer(1004) { hint })
        assertFalse(offer(1005, ::unexpected))
        assertEquals(hint, swipe.offered)
        swipe.cancel()
        assertEquals(null, swipe.offered)
        assertFalse(offer(1006, ::unexpected))
        swipe.down(1200, 44f, 60f)
        assertFalse(offer(1281, ::unexpected))
        swipe.down(1400, 44f, 60f)
        assertTrue(offer(1404) { hint })
    }

    @Test fun onlyTheSameVisibleCurlCanStayUpWhenTheBridgeTakesOver() {
        val hint = NativePaperArgs().apply {
            owner = 4; generation = 8; turnId = 3; key = "a"; next = "b"; previous = "z"
        }
        val start = NativePaperArgs().apply {
            owner = 4; generation = 8; turnId = 3; key = "a"; destination = "b"
        }
        assertTrue(hint.continuesAs(start, -1))
        assertFalse(hint.continuesAs(start, 0))
        assertFalse(hint.continuesAs(start, 1))
        start.destination = "c"
        assertFalse(hint.continuesAs(start, -1))
        start.destination = "z"; start.forward = false
        assertTrue(hint.continuesAs(start, 1))
        start.rtl = true
        assertFalse(hint.continuesAs(start, -1))
        hint.rtl = true
        assertTrue(hint.continuesAs(start, -1))
        start.released = true
        assertFalse(hint.continuesAs(start, -1))
        start.released = false; start.flip = true
        assertFalse(hint.continuesAs(start, -1))
        start.flip = false; start.columns = 2
        assertFalse(hint.continuesAs(start, -1))
        start.columns = 1; start.generation++
        assertFalse(hint.continuesAs(start, -1))
        start.generation--; start.turnId++
        assertFalse(hint.continuesAs(start, -1))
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

    @Test fun aDisplayWakeAfterReadingOnlyPreparesTheNextContactAfterAConfirmedCurl() {
        val swipe = PaperSwipeWarmup()
        // Opening a book, tapping a control, or holding text must not keep pre-warming.
        assertFalse(swipe.down(4000, ready = true, displayWoke = true))
        assertFalse(swipe.down(8100, ready = true, displayWoke = true))
        assertTrue(swipe.claim(8103))
        swipe.confirmed(8130)

        assertTrue(swipe.down(15000, ready = true, displayWoke = true))
        assertEquals(95f, swipe.duration(170f, 0.4f, 3f), 0f)
        assertFalse(swipe.claim(15003))
        assertFalse(swipe.move(15010, 30f, 0f))
        assertFalse(swipe.down(18000, ready = true, displayWoke = true))

        swipe.confirmed(18010)
        swipe.cancel()
        assertFalse(swipe.down(21000, ready = true, displayWoke = true))
        swipe.confirmed(21010)
        assertFalse(swipe.down(24000, ready = false, displayWoke = true))
        swipe.confirmed(24010)
        assertFalse(swipe.down(27000, ready = true, displayWoke = false))
        assertTrue(swipe.claim(27010))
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
