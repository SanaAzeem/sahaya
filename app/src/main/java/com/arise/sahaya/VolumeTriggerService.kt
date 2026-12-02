package com.arise.sahaya

import android.accessibilityservice.AccessibilityService
import android.view.KeyEvent
import android.view.accessibility.AccessibilityEvent

/**
 * Watches ONLY the volume-down key. Three quick presses (within 2 seconds)
 * start the manual alert countdown in GuardService.
 * It does not read the screen or any other key.
 */
class VolumeTriggerService : AccessibilityService() {

    companion object {
        const val PRESSES_NEEDED = 3
        const val WINDOW_MS = 2000L
    }

    private val presses = ArrayDeque<Long>()

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        // not used: we only listen to the volume key below
    }

    override fun onInterrupt() {}

    override fun onKeyEvent(event: KeyEvent): Boolean {
        if (event.keyCode == KeyEvent.KEYCODE_VOLUME_DOWN &&
            event.action == KeyEvent.ACTION_DOWN &&
            event.repeatCount == 0
        ) {
            val now = System.currentTimeMillis()
            presses.addLast(now)
            while (presses.isNotEmpty() && now - presses.first() > WINDOW_MS) {
                presses.removeFirst()
            }
            if (presses.size >= PRESSES_NEEDED) {
                presses.clear()
                GuardService.manualTrigger()
            }
        }
        return false   // let the volume change normally
    }
}
