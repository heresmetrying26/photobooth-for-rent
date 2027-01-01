#include "DnpUsbLink.h"
#include "../shared/DnpUsbShared.h"

#include <Block.h>
#include <IOKit/IOKitLib.h>
#include <mach/mach.h>

size_t pb_dnp_max_send(void) { return PB_DNP_MAX_SEND; }
size_t pb_dnp_max_receive(void) { return PB_DNP_MAX_RECEIVE; }

int pb_dnp_count(void)
{
    io_iterator_t list = IO_OBJECT_NULL;
    if (IOServiceGetMatchingServices(MACH_PORT_NULL, IOServiceNameMatching(PB_DNP_SERVICE), &list) != KERN_SUCCESS) return 0;
    int n = 0;
    for (io_service_t s; (s = IOIteratorNext(list)) != IO_OBJECT_NULL; n++) IOObjectRelease(s);
    IOObjectRelease(list);
    return n;
}

static void (^gChanged)(void);

// The list must be emptied each time, or the system sends no further news.
static void onChange(void * context, io_iterator_t list)
{
    (void)context;
    for (io_service_t s; (s = IOIteratorNext(list)) != IO_OBJECT_NULL; ) IOObjectRelease(s);
    if (gChanged) gChanged();
}

void pb_dnp_watch(dispatch_queue_t queue, void (^changed)(void))
{
    if (gChanged) return;
    IONotificationPortRef port = IONotificationPortCreate(MACH_PORT_NULL);
    if (port == NULL) return;
    gChanged = Block_copy(changed);
    IONotificationPortSetDispatchQueue(port, queue);
    io_iterator_t came = IO_OBJECT_NULL, went = IO_OBJECT_NULL;
    if (IOServiceAddMatchingNotification(port, kIOFirstMatchNotification, IOServiceNameMatching(PB_DNP_SERVICE), onChange, NULL, &came) == KERN_SUCCESS)
        onChange(NULL, came);
    if (IOServiceAddMatchingNotification(port, kIOTerminatedNotification, IOServiceNameMatching(PB_DNP_SERVICE), onChange, NULL, &went) == KERN_SUCCESS)
        onChange(NULL, went);
}

int32_t pb_dnp_open(uint32_t * connection)
{
    *connection = IO_OBJECT_NULL;
    io_service_t service = IOServiceGetMatchingService(MACH_PORT_NULL, IOServiceNameMatching(PB_DNP_SERVICE));
    if (service == IO_OBJECT_NULL) return kIOReturnNoDevice;
    io_connect_t c = IO_OBJECT_NULL;
    kern_return_t ret = IOServiceOpen(service, mach_task_self(), 0, &c);
    IOObjectRelease(service);
    if (ret == KERN_SUCCESS) *connection = c;
    return ret;
}

void pb_dnp_close(uint32_t connection)
{
    if (connection != IO_OBJECT_NULL) IOServiceClose(connection);
}

int32_t pb_dnp_send(uint32_t connection, const void * bytes, size_t length, uint32_t timeoutMs, uint32_t * moved)
{
    uint64_t in[1] = { timeoutMs }, out[2] = { 0, 0 };
    uint32_t outCount = 2;
    *moved = 0;
    kern_return_t ret = IOConnectCallMethod(connection, kPBDnpSend, in, 1, bytes, length, out, &outCount, NULL, NULL);
    if (ret != KERN_SUCCESS) return ret;
    *moved = (uint32_t)out[0];
    return (int32_t)(uint32_t)out[1];
}

int32_t pb_dnp_receive(uint32_t connection, void * bytes, size_t length, uint32_t timeoutMs, uint32_t * moved)
{
    *moved = 0;
    if (length < PB_DNP_MAX_RECEIVE) return kIOReturnBadArgument;
    uint64_t in[2] = { PB_DNP_MAX_RECEIVE, timeoutMs }, out[2] = { 0, 0 };
    uint32_t outCount = 2;
    size_t got = PB_DNP_MAX_RECEIVE;
    kern_return_t ret = IOConnectCallMethod(connection, kPBDnpReceive, in, 2, NULL, 0, out, &outCount, bytes, &got);
    if (ret != KERN_SUCCESS) return ret;
    *moved = (uint32_t)out[0];
    return (int32_t)(uint32_t)out[1];
}
