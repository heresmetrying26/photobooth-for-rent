#include <os/log.h>

#include <DriverKit/DriverKit.h>
#include <DriverKit/IOLib.h>
#include <DriverKit/IOMemoryMap.h>
#include <DriverKit/IOUserServer.h>
#include <DriverKit/OSData.h>

#include "DnpUsbUserClient.h"
#include "DnpUsbDriver.h"
#include "../shared/DnpUsbShared.h"

struct DnpUsbUserClient_IVars
{
    DnpUsbDriver * driver;
};

bool DnpUsbUserClient::init()
{
    if (!super::init()) return false;
    ivars = IONewZero(DnpUsbUserClient_IVars, 1);
    return ivars != nullptr;
}

void DnpUsbUserClient::free()
{
    if (ivars != nullptr) OSSafeReleaseNULL(ivars->driver);
    IOSafeDeleteNULL(ivars, DnpUsbUserClient_IVars, 1);
    super::free();
}

kern_return_t
IMPL(DnpUsbUserClient, Start)
{
    kern_return_t ret = Start(provider, SUPERDISPATCH);
    if (ret != kIOReturnSuccess) return ret;
    DnpUsbDriver * driver = OSDynamicCast(DnpUsbDriver, provider);
    if (driver == nullptr) { Stop(provider, SUPERDISPATCH); return kIOReturnError; }
    driver->retain();
    ivars->driver = driver;
    return kIOReturnSuccess;
}

kern_return_t
IMPL(DnpUsbUserClient, Stop)
{
    OSSafeReleaseNULL(ivars->driver);
    return Stop(provider, SUPERDISPATCH);
}

// Both calls answer "success" with the USB result in scalarOutput[1]: on an error the system would drop the byte count and any
// bytes that did arrive.
static kern_return_t answer(IOUserClientMethodArguments * a, uint32_t moved, kern_return_t result)
{
    a->scalarOutput[0] = moved;
    a->scalarOutput[1] = static_cast<uint32_t>(result);
    a->scalarOutputCount = 2;
    return kIOReturnSuccess;
}

kern_return_t
DnpUsbUserClient::ExternalMethod(uint64_t selector, IOUserClientMethodArguments * a,
                                 const IOUserClientMethodDispatch * dispatch, OSObject * target, void * reference)
{
    if (ivars->driver == nullptr) return kIOReturnNotOpen;
    if (a == nullptr || a->scalarOutput == nullptr || a->scalarOutputCount < 2 || a->scalarInput == nullptr) return kIOReturnBadArgument;
    uint32_t moved = 0;

    switch (selector) {
        case kPBDnpSend: {
            if (a->scalarInputCount < 1) return kIOReturnBadArgument;
            uint32_t timeoutMs = static_cast<uint32_t>(a->scalarInput[0]);
            // Up to 4096 bytes arrive inside the call, more than that as shared memory.
            if (a->structureInput != nullptr) {
                kern_return_t ret = ivars->driver->Send(a->structureInput->getBytesNoCopy(),
                                                        static_cast<uint32_t>(a->structureInput->getLength()), timeoutMs, &moved);
                return answer(a, moved, ret);
            }
            if (a->structureInputDescriptor == nullptr) return kIOReturnBadArgument;
            IOMemoryMap * map = nullptr;
            kern_return_t ret = a->structureInputDescriptor->CreateMapping(kIOMemoryMapReadOnly, 0, 0, 0, 0, &map);
            if (ret != kIOReturnSuccess || map == nullptr) return ret != kIOReturnSuccess ? ret : kIOReturnNoMemory;
            uint64_t length = map->GetLength();
            ret = length > PB_DNP_MAX_SEND ? kIOReturnBadArgument
                : ivars->driver->Send(reinterpret_cast<const void *>(map->GetAddress()), static_cast<uint32_t>(length), timeoutMs, &moved);
            OSSafeReleaseNULL(map);
            return answer(a, moved, ret);
        }
        case kPBDnpReceive: {
            if (a->scalarInputCount < 2) return kIOReturnBadArgument;
            uint64_t most = a->scalarInput[0];
            if (most < PB_DNP_MAX_RECEIVE || a->structureOutputMaximumSize < PB_DNP_MAX_RECEIVE) return kIOReturnBadArgument;
            uint8_t bytes[PB_DNP_MAX_RECEIVE];
            kern_return_t ret = ivars->driver->Receive(bytes, sizeof(bytes), static_cast<uint32_t>(a->scalarInput[1]), &moved);
            if (moved > 0) {
                a->structureOutput = OSData::withBytes(bytes, moved);
                if (a->structureOutput == nullptr) return kIOReturnNoMemory;
            }
            return answer(a, moved, ret);
        }
        default:
            return kIOReturnUnsupported;
    }
}
