// Plain C calls from the iPad app to the DNP printer driver (driver/), through IOKit.
#ifndef DnpUsbLink_h
#define DnpUsbLink_h

#include <stddef.h>
#include <stdint.h>
#include <dispatch/dispatch.h>

// How many DNP printers the driver is attached to now: the driver is switched on in Settings and the printer is plugged in.
int pb_dnp_count(void);

// Calls `changed` on `queue` each time a printer appears or goes away. Call once.
void pb_dnp_watch(dispatch_queue_t _Nonnull queue, void (^ _Nonnull changed)(void));

// Opens the first printer. 0 = opened, and *connection is set.
int32_t pb_dnp_open(uint32_t * _Nonnull connection);
void pb_dnp_close(uint32_t connection);

// Both return the USB result (0 = fine) and the number of bytes moved. A send is at most pb_dnp_max_send() bytes, and a receive
// buffer must hold at least pb_dnp_max_receive() bytes.
int32_t pb_dnp_send(uint32_t connection, const void * _Nonnull bytes, size_t length, uint32_t timeoutMs, uint32_t * _Nonnull moved);
int32_t pb_dnp_receive(uint32_t connection, void * _Nonnull bytes, size_t length, uint32_t timeoutMs, uint32_t * _Nonnull moved);
size_t pb_dnp_max_send(void);
size_t pb_dnp_max_receive(void);

#endif
