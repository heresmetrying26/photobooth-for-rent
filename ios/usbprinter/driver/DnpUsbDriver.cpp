#include <os/log.h>
#include <string.h>

#include <DriverKit/DriverKit.h>
#include <DriverKit/IOLib.h>
#include <DriverKit/IOBufferMemoryDescriptor.h>
#include <DriverKit/IOUserServer.h>
#include <USBDriverKit/USBDriverKit.h>

#include "DnpUsbDriver.h"
#include "../shared/DnpUsbShared.h"

#define LOG(fmt, ...) os_log(OS_LOG_DEFAULT, "pb4u-dnp: " fmt, ##__VA_ARGS__)

struct DnpUsbDriver_IVars
{
    IOUSBHostInterface * interface;
    bool opened;
    IOUSBHostPipe * out;
    IOUSBHostPipe * in;                       // null when the printer has no way to answer
    IOBufferMemoryDescriptor * outBuffer;     // PB_DNP_MAX_SEND bytes
    IOBufferMemoryDescriptor * inBuffer;      // PB_DNP_MAX_RECEIVE bytes
};

bool DnpUsbDriver::init()
{
    if (!super::init()) return false;
    ivars = IONewZero(DnpUsbDriver_IVars, 1);
    return ivars != nullptr;
}

static void letGo(DnpUsbDriver_IVars * v)
{
    OSSafeReleaseNULL(v->out);
    OSSafeReleaseNULL(v->in);
    OSSafeReleaseNULL(v->outBuffer);
    OSSafeReleaseNULL(v->inBuffer);
}

void DnpUsbDriver::free()
{
    if (ivars != nullptr) {
        letGo(ivars);
        OSSafeReleaseNULL(ivars->interface);
    }
    IOSafeDeleteNULL(ivars, DnpUsbDriver_IVars, 1);
    super::free();
}

kern_return_t
IMPL(DnpUsbDriver, Start)
{
    kern_return_t ret = Start(provider, SUPERDISPATCH);
    if (ret != kIOReturnSuccess) return ret;

    const IOUSBConfigurationDescriptor * config = nullptr;
    const IOUSBInterfaceDescriptor * face = nullptr;
    const IOUSBEndpointDescriptor * end = nullptr;

    IOUSBHostInterface * interface = OSDynamicCast(IOUSBHostInterface, provider);
    if (interface == nullptr) { ret = kIOReturnNoDevice; goto failed; }
    interface->retain();
    ivars->interface = interface;

    ret = interface->Open(this, 0, nullptr);
    if (ret != kIOReturnSuccess) { LOG("open failed 0x%x", ret); goto failed; }
    ivars->opened = true;

    // The printer's two bulk endpoints: one to send the job, one for its answers.
    config = interface->CopyConfigurationDescriptor();
    face = config ? interface->GetInterfaceDescriptor(config) : nullptr;
    if (face == nullptr) { ret = kIOReturnError; LOG("no interface descriptor"); goto failed; }
    while ((end = IOUSBGetNextEndpointDescriptor(config, face, reinterpret_cast<const IOUSBDescriptorHeader *>(end))) != nullptr) {
        if (IOUSBGetEndpointType(end) != kIOUSBEndpointTypeBulk) continue;
        bool isIn = IOUSBGetEndpointDirection(end) == kIOUSBEndpointDirectionIn;
        IOUSBHostPipe ** slot = isIn ? &ivars->in : &ivars->out;
        if (*slot != nullptr) continue;
        ret = interface->CopyPipe(IOUSBGetEndpointAddress(end), slot);
        if (ret != kIOReturnSuccess) { LOG("pipe 0x%x failed 0x%x", IOUSBGetEndpointAddress(end), ret); goto failed; }
    }
    if (ivars->out == nullptr) { ret = kIOReturnUnsupported; LOG("no bulk endpoint to print on"); goto failed; }

    ret = interface->CreateIOBuffer(kIOMemoryDirectionOut, PB_DNP_MAX_SEND, &ivars->outBuffer);
    if (ret == kIOReturnSuccess && ivars->in != nullptr)
        ret = interface->CreateIOBuffer(kIOMemoryDirectionIn, PB_DNP_MAX_RECEIVE, &ivars->inBuffer);
    if (ret != kIOReturnSuccess) { LOG("buffer failed 0x%x", ret); goto failed; }

    ret = RegisterService();
    if (ret != kIOReturnSuccess) { LOG("register failed 0x%x", ret); goto failed; }

    IOUSBHostFreeDescriptor(config);
    LOG("ready, answers: %d", ivars->in != nullptr);
    return kIOReturnSuccess;

failed:
    if (config != nullptr) IOUSBHostFreeDescriptor(config);
    letGo(ivars);
    if (ivars->opened) { ivars->interface->Close(this, 0); ivars->opened = false; }
    Stop(provider, SUPERDISPATCH);
    return ret;
}

kern_return_t
IMPL(DnpUsbDriver, Stop)
{
    LOG("stop");
    letGo(ivars);
    if (ivars->opened) { ivars->interface->Close(this, 0); ivars->opened = false; }
    return Stop(provider, SUPERDISPATCH);
}

kern_return_t
IMPL(DnpUsbDriver, NewUserClient)
{
    IOService * client = nullptr;
    kern_return_t ret = Create(this, "UserClientProperties", &client);
    if (ret != kIOReturnSuccess) { LOG("user client failed 0x%x", ret); return ret; }
    *userClient = OSDynamicCast(IOUserClient, client);
    if (*userClient == nullptr) { client->release(); return kIOReturnError; }
    return kIOReturnSuccess;
}

// A halted endpoint refuses everything until it is cleared.
static void clearIfStalled(IOUSBHostPipe * pipe, kern_return_t ret)
{
    if (ret == kUSBHostReturnPipeStalled) pipe->ClearStall(true);
}

kern_return_t
DnpUsbDriver::Send(const void * bytes, uint32_t length, uint32_t timeoutMs, uint32_t * moved)
{
    *moved = 0;
    if (ivars->out == nullptr || ivars->outBuffer == nullptr) return kIOReturnNotOpen;
    if (bytes == nullptr || length == 0 || length > PB_DNP_MAX_SEND) return kIOReturnBadArgument;

    IOAddressSegment range = {};
    kern_return_t ret = ivars->outBuffer->GetAddressRange(&range);
    if (ret != kIOReturnSuccess) return ret;
    memcpy(reinterpret_cast<void *>(range.address), bytes, length);

    ret = ivars->out->IO(ivars->outBuffer, length, moved, timeoutMs);
    clearIfStalled(ivars->out, ret);
    return ret;
}

kern_return_t
DnpUsbDriver::Receive(void * bytes, uint32_t length, uint32_t timeoutMs, uint32_t * moved)
{
    *moved = 0;
    if (ivars->in == nullptr || ivars->inBuffer == nullptr) return kIOReturnUnsupported;
    if (bytes == nullptr || length < PB_DNP_MAX_RECEIVE) return kIOReturnBadArgument;

    // Always ask for the whole buffer: a shorter request overruns when the printer sends a full packet.
    kern_return_t ret = ivars->in->IO(ivars->inBuffer, PB_DNP_MAX_RECEIVE, moved, timeoutMs);
    clearIfStalled(ivars->in, ret);
    if (*moved == 0) return ret;

    IOAddressSegment range = {};
    kern_return_t got = ivars->inBuffer->GetAddressRange(&range);
    if (got != kIOReturnSuccess) { *moved = 0; return got; }
    memcpy(bytes, reinterpret_cast<const void *>(range.address), *moved);
    return ret;
}
