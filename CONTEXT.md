# Context
**Current Task:** Epson L8050 USB printing on Android - client confirmed printing on 1.2.41.
**Key Decisions:**
- L8050 USB default = plain RGB (dsnd); RHV2 opt-in only (stalled the client's printer).
- Client PID 0x1331 added; printer lists END4, so plain bulk USB.
- 1.2.41 USB & IPP report shows port status and recent USB print log.
**Next Steps:**
- Test 2x6 strip, 720 dpi, A4 on a real L8050.
- Add an A4-vs-loaded-paper guard if A4 jobs still misbehave.
- Optional: more checks on RHV2 before enabling it.
