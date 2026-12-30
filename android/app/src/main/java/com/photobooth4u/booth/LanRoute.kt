package com.photobooth4u.booth

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import java.net.HttpURLConnection
import java.net.Inet4Address
import java.net.InetAddress
import java.net.URL

/**
 * Opens a connection to a device on the booth Wi-Fi.
 *
 * On a router or laptop hotspot without internet, Android keeps mobile data as the default network, so a plain
 * URL.openConnection() to 192.168.x.x goes out over 4G / 5G and never arrives although the Wi-Fi is connected. (The Roving
 * bridge has its own version of this.) Only a Wi-Fi / Ethernet network whose own address range holds the target is used;
 * anything else (this phone is the hotspot itself, a routed address) goes the normal way, as before.
 */
object LanRoute {
    private val IPV4 = Regex("^\\d{1,3}(?:\\.\\d{1,3}){3}$")

    fun sameSubnet(a: ByteArray, b: ByteArray, prefix: Int): Boolean {
        if (a.size != 4 || b.size != 4 || prefix !in 1..32) return false
        fun num(x: ByteArray): Long = x.fold(0L) { acc, v -> (acc shl 8) or (v.toLong() and 0xFF) }
        return (num(a) shr (32 - prefix)) == (num(b) shr (32 - prefix))
    }

    @Suppress("DEPRECATION")
    private fun networkFor(ctx: Context, host: String): Network? {
        if (!IPV4.matches(host)) return null
        return try {
            val target = InetAddress.getByName(host).address      // digits only: no name lookup
            val cm = ctx.applicationContext.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return null
            cm.allNetworks.firstOrNull { n ->
                val caps = cm.getNetworkCapabilities(n)
                caps != null && !caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN) &&
                    (caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)) &&
                    cm.getLinkProperties(n)?.linkAddresses?.any {
                        it.address is Inet4Address && sameSubnet(it.address.address, target, it.prefixLength)
                    } == true
            }
        } catch (_: Exception) { null }
    }

    fun open(ctx: Context, url: String): HttpURLConnection {
        val u = URL(url)
        return (networkFor(ctx, u.host)?.openConnection(u) ?: u.openConnection()) as HttpURLConnection
    }
}
