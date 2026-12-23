# Test of the GoPro live picture during a recording, without a GoPro or a tablet

`gopro.py` pretends to be a GoPro (HTTP on 127.0.0.1:8080, live MPEG-TS to UDP 8554). `Main.kt` runs the app's own `GoProCamera` against it: connect, two 6 second spins, copy. `fakes/` holds small stand-ins for the Android classes.

1. Stream: `ffmpeg -i clip.mp4 -an -c:v libx264 -b:v 10M -bf 0 -g 30 -f mpegts src.ts`
2. Copy `GoProCamera.kt`, `GoProStream.kt`, `SpinDiag.kt` next to the fakes. In `detect()` of the copy, replace `candidates()` with `listOf(Cand("127.0.0.1", "usb", null))`.
3. `kotlinc -nowarn <that folder> Main.kt -include-runtime -d t.jar`
4. `python3 gopro.py "HERO12 Black" ok src.ts &` then `java -jar t.jar`

Cases (second argument): `ok`, `photo` (camera in Photo mode), `dies` (stream stops when recording starts), `diesafter` (stops when it ends), `refuse` (no recording with the stream on), `novf` (no viewfinder picture), `stuck` (HTTP 500 on every start until the app takes control again), `busy` (busy for 3 seconds), `leftrec` (still recording from before), `late` (records, but answers too late), `nocard`, `dead` (never starts). Use "HERO11 Black" for a model that needs webcam mode.
