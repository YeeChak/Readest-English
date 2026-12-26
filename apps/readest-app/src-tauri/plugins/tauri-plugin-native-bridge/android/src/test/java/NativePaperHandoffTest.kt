package com.readest.native_bridge

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class NativePaperHandoffTest {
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
