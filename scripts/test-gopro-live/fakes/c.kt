package android.hardware.usb
class UsbInterface{val interfaceClass=0;val interfaceSubclass=0;val interfaceProtocol=0}
class UsbDevice{val vendorId=0;val interfaceCount=0;fun getInterface(i:Int)=UsbInterface()}
class UsbManager{val deviceList=HashMap<String,UsbDevice>()}
