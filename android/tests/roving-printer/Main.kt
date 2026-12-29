package com.photobooth4u.booth

import com.photobooth4u.booth.RovingPrinterManager.PrinterTarget
import com.photobooth4u.booth.RovingPrinterManager.TargetKind

private var bad = 0
private fun check(what: String, got: PrinterTarget?, want: PrinterTarget?) {
    val ok = got == want
    if (!ok) bad++
    println((if (ok) "  ok   " else "  FAIL ") + what + if (ok) "" else " | got ${got?.id} want ${want?.id}")
}
private fun usb(n: Int, name: String) = PrinterTarget("usb:/dev/bus/usb/001/00$n", "$name (USB)", TargetKind.USB_DIRECT, "usb:/dev/bus/usb/001/00$n")

fun main() {
    val desk = PrinterTarget("desk:primary", "Laptop Photographer Desk", TargetKind.LAPTOP_DESK, "http://192.168.1.5:47777")
    val wifi = PrinterTarget("net:192.168.1.40", "Canon SELPHY CP1500", TargetKind.WIFI_LAN, "192.168.1.40")
    val ap = PrinterTarget("net:192.168.223.1", "Epson L8050", TargetKind.WIFI_DIRECT, "192.168.223.1", isWifiDirect = true)
    val locked = PrinterTarget("station:x", "HiTi (LAPTOP)", TargetKind.LAPTOP_STATION, "http://x", needsPin = true)
    val old = usb(4, "Epson L8050"); val again = usb(5, "Epson L8050"); val dnp = usb(6, "DNP DS-RX1")
    val noName = usb(5, "Epson printer")
    val c = RovingPrinterChoice

    check("replugged: same USB printer at its new address", c.choose(listOf(again), old, true, false, true), again)
    check("replugged before Allow: other name, still followed", c.choose(listOf(noName), old, true, false, true), noName)
    check("replugged with a second USB printer: followed by name", c.choose(listOf(dnp, again), old, true, false, true), again)
    check("unplugged: waits for it", c.choose(listOf(), old, true, false, true), old)
    check("unplugged: waits, does not print on the laptop instead", c.choose(listOf(desk), old, false, false, true), old)
    check("laptop chosen by the app, USB plugged in", c.choose(listOf(desk, usb(4, "Epson L8050")), desk, false, false, true), old)
    check("laptop tapped by the person, USB plugged in", c.choose(listOf(desk, old), desk, true, false, true), desk)
    check("tapped Wi-Fi printer is gone, USB is there", c.choose(listOf(old), wifi, true, false, true), old)
    check("tapped Wi-Fi printer not found yet, still searching", c.choose(listOf(old), wifi, true, false, false), wifi)
    check("tapped USB while on the printer's own Wi-Fi", c.choose(listOf(ap, old), old, true, true, true), old)
    check("on the printer's own Wi-Fi, no USB", c.choose(listOf(ap, desk), desk, false, true, true), ap)
    check("nothing saved: USB first", c.choose(listOf(ap, wifi, desk, old), null, false, false, true), old)
    check("nothing saved, no USB: Wi-Fi before the laptop desk", c.choose(listOf(desk, wifi), null, false, false, true), wifi)
    check("a station that needs a PIN is never picked", c.choose(listOf(locked), null, false, false, true), null)
    check("nothing found", c.choose(listOf(), null, false, false, true), null)
    if (bad > 0) { println("$bad FAILED"); kotlin.system.exitProcess(1) }
    println("OK: roving printer choice (15 checks)")
}
