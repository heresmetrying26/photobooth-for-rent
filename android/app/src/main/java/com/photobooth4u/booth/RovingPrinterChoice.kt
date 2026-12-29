package com.photobooth4u.booth

import com.photobooth4u.booth.RovingPrinterManager.PrinterTarget
import com.photobooth4u.booth.RovingPrinterManager.TargetKind

/**
 * Which printer the roving screen should be on, from what is connected right now. No Android calls in here, so
 * android/tests/roving-printer can run it on a computer.
 *
 * A USB printer gets a new address (/dev/bus/usb/001/00N) every time it is plugged in or switched on, and Android only
 * tells us its real name after "Allow". So a saved USB printer is followed by name, then by "the USB printer that is there".
 */
object RovingPrinterChoice {
    /**
     * @param found      printers seen now; unplugged USB printers must already be out of it
     * @param cur        the printer in use or saved from last time
     * @param curPicked  true when the person tapped it, false when the app chose it
     * @param onPrinterAp the phone is on a printer's own Wi-Fi (Epson, Brother or SELPHY Wi-Fi Direct)
     * @param settled    false while a search is still running, so a picked Wi-Fi printer that answers late is not replaced
     */
    fun choose(
        found: List<PrinterTarget>,
        cur: PrinterTarget?,
        curPicked: Boolean,
        onPrinterAp: Boolean,
        settled: Boolean
    ): PrinterTarget? {
        val ready = found.filter { !it.needsPin }
        val usb = ready.filter { it.kind == TargetKind.USB_DIRECT }
        val ap = if (onPrinterAp) ready.firstOrNull { it.kind == TargetKind.WIFI_DIRECT } else null
        val match = cur?.let { c ->
            ready.firstOrNull { it.id == c.id }
                ?: ready.firstOrNull {
                    it.kind == c.kind && (
                        it.name.equals(c.name, ignoreCase = true) ||
                            (c.subPrinterName.isNotEmpty() && it.subPrinterName.equals(c.subPrinterName, ignoreCase = true))
                        )
                }
                ?: if (c.kind == TargetKind.USB_DIRECT) usb.firstOrNull() else null
        }

        // The USB printer in use is plugged in: stay on it.
        if (match != null && match.kind == TargetKind.USB_DIRECT) return match
        // The person's own choice stays while it is there, or while we are still looking for it.
        if (cur != null && curPicked && cur.kind != TargetKind.USB_DIRECT && (match != null || !settled)) return ap ?: match ?: cur
        // A printer on the cable beats one the app chose by itself, and one that is no longer there.
        usb.firstOrNull()?.let { return it }
        if (ap != null) return ap
        if (match != null) return match
        if (cur != null) return cur
        for (k in listOf(TargetKind.WIFI_DIRECT, TargetKind.LAPTOP_STATION, TargetKind.WIFI_LAN, TargetKind.LAPTOP_DESK, TargetKind.BLUETOOTH)) {
            ready.firstOrNull { it.kind == k }?.let { return it }
        }
        return null
    }
}
