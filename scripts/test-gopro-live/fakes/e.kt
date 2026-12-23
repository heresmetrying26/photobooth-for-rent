package android.net
import java.net.*
class Network{fun bindSocket(s:DatagramSocket){} fun openConnection(u:URL):URLConnection=u.openConnection()}
class LinkAddress{val address:InetAddress=InetAddress.getLoopbackAddress()}
class LinkProperties{val linkAddresses=ArrayList<LinkAddress>()}
class ConnectivityManager{val allNetworks=arrayOf<Network>();fun getLinkProperties(n:Network):LinkProperties?=null}
object Uri{fun encode(s:String)=s}
