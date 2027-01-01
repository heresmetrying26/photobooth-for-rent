package com.photobooth4u.booth

/** Pretend time: waiting costs nothing, but a sheet still takes its 45 seconds. */
object Clock {
    var now = 1_000_000L
    fun sleep(ms: Long) { now += ms }
}

object Log { fun i(t: String, m: String) {}; fun w(t: String, m: String, e: Throwable? = null) {} }
object EpsonLModels { fun isKnown(d: UsbDevice) = false }
object CanonSelphyJob { fun bleedJpeg(j: ByteArray, w: Double, h: Double) = j }
object Base64 { const val DEFAULT = 0; fun decode(s: String, f: Int): ByteArray = java.util.Base64.getMimeDecoder().decode(s) }
class PrintColorAdj { val isNoop = true; companion object { fun from(o: org.json.JSONObject) = PrintColorAdj() } }
fun android.graphics.Bitmap.applyColorAdj(a: PrintColorAdj) = this

// The CP1500's interfaces, from a client's USB & IPP report: #0 alt0 7/1/2, #0 alt1 7/1/4, #1 alt0 vendor, #1 alt1 7/1/4.
object UsbConstants { const val USB_ENDPOINT_XFER_BULK = 2; const val USB_DIR_OUT = 0; const val USB_DIR_IN = 128 }
class UsbEndpoint(val direction: Int) { val type = UsbConstants.USB_ENDPOINT_XFER_BULK }
class UsbInterface(val id: Int, val alternateSetting: Int, val interfaceClass: Int, val interfaceSubclass: Int, val interfaceProtocol: Int) {
    private val eps = if (interfaceClass == 7) listOf(UsbEndpoint(UsbConstants.USB_DIR_OUT), UsbEndpoint(UsbConstants.USB_DIR_IN)) else emptyList()
    val endpointCount = eps.size
    fun getEndpoint(i: Int) = eps[i]
}
class UsbDevice {
    val deviceName = "/dev/bus/usb/001/002"; val vendorId = 0x04a9; val productId = 0x3302
    private val ifs = listOf(UsbInterface(0, 0, 7, 1, 2), UsbInterface(0, 1, 7, 1, 4), UsbInterface(1, 0, 255, 0, 0), UsbInterface(1, 1, 7, 1, 4))
    val interfaceCount = ifs.size
    fun getInterface(i: Int) = ifs[i]
}
class UsbManager(private val port: UsbPort) { fun openDevice(d: UsbDevice): UsbDeviceConnection? = UsbDeviceConnection(port) }
class UsbDeviceConnection(private val port: UsbPort) {
    fun claimInterface(i: UsbInterface, force: Boolean) = true
    fun setInterface(i: UsbInterface): Boolean { check(i.interfaceProtocol == 4) { "not the IPP side of the printer" }; return true }
    fun releaseInterface(i: UsbInterface) = true
    fun close() {}
    fun bulkTransfer(ep: UsbEndpoint, b: ByteArray, len: Int, ms: Int) = bulkTransfer(ep, b, 0, len, ms)
    fun bulkTransfer(ep: UsbEndpoint, b: ByteArray, off: Int, len: Int, ms: Int): Int =
        if (ep.direction == UsbConstants.USB_DIR_OUT) port.write(b, off, len, ms) else port.read(b, len, ms)
}

/** The cable: bytes of HTTP requests go in, answers come out when the printer has them ready. What nobody has read yet stays in the pipe. */
class UsbPort(private val printer: PretendPrinter) {
    private var inbox = java.io.ByteArrayOutputStream()
    private class Out(val at: Long, var bytes: ByteArray)
    private val outbox = ArrayList<Out>()

    fun write(b: ByteArray, off: Int, len: Int, ms: Int): Int {
        if (inbox.size() > 0 && printer.cutsOff(inbox.size())) { inbox.reset(); Clock.now += ms; return -1 }
        inbox.write(b, off, len)
        Clock.now += 1 + len / 1024
        val all = inbox.toByteArray()
        val text = String(all, 0, minOf(all.size, 600), Charsets.ISO_8859_1)
        val end = text.indexOf("\r\n\r\n")
        if (end > 0) {
            val n = Regex("Content-Length: (\\d+)").find(text)!!.groupValues[1].toInt()
            if (all.size >= end + 4 + n) {
                inbox.reset()
                for ((wait, bytes) in printer.answer(all.copyOfRange(end + 4, end + 4 + n))) outbox.add(Out(Clock.now + wait, bytes))
            }
        }
        return len
    }

    fun read(b: ByteArray, len: Int, ms: Int): Int {
        val o = outbox.minByOrNull { it.at }
        if (o == null || o.at > Clock.now + ms) { Clock.now += ms; return -1 }
        Clock.now = maxOf(Clock.now, o.at)
        val n = minOf(len, 512, o.bytes.size)
        o.bytes.copyInto(b, 0, 0, n)
        o.bytes = o.bytes.copyOfRange(n, o.bytes.size)
        if (o.bytes.isEmpty()) outbox.remove(o)
        return n
    }
}
