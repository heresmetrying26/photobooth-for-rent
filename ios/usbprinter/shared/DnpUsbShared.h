// The calls between the iPad app and its DNP printer driver (the driver extension). Used by both sides.
#ifndef DnpUsbShared_h
#define DnpUsbShared_h

// The driver's service name in the system (the IOUserClass in driver/Info.plist).
#define PB_DNP_SERVICE "DnpUsbDriver"

// Most bytes in one send call. The app cuts a print job (about 7 MB for a 4x6) into pieces of this size.
#define PB_DNP_MAX_SEND (128 * 1024)
// Most bytes in one receive call. A whole number of USB packets, and small enough to travel inside the call itself.
#define PB_DNP_MAX_RECEIVE 4096

enum {
    // in: [0] timeout in ms, plus the bytes.  out: [0] bytes the printer took, [1] the USB result (kern_return_t)
    kPBDnpSend = 0,
    // in: [0] most bytes wanted, [1] timeout in ms.  out: [0] bytes received, [1] the USB result, plus the bytes
    kPBDnpReceive = 1
};

#endif
