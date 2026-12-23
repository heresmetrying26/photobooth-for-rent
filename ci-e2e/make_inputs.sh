set -euo pipefail
out=android/app/src/androidTest/assets
mkdir -p $out
x264="-c:v libx264 -pix_fmt yuv420p -r 30"
# the "camera" recording: moving test picture, 300 Hz sound
ffmpeg -loglevel error -y -f lavfi -i testsrc2=size=720x1280:rate=30:duration=6 -f lavfi -i sine=frequency=300:sample_rate=44100:duration=6 $x264 -c:a aac -shortest $out/spin.mp4
# intro: red over white, with its own 1000 Hz sound
ffmpeg -loglevel error -y -f lavfi -i color=red:size=1080x1920:rate=30:duration=2 -f lavfi -i sine=frequency=1000:sample_rate=48000:duration=2 -vf "drawbox=x=0:y=1440:w=1080:h=480:color=white:t=fill" $x264 -c:a aac -shortest $out/intro.mp4
# outro: a WIDE clip with a silent sound track, coloured bars with a yellow left edge
ffmpeg -loglevel error -y -f lavfi -i smptebars=size=1920x1080:rate=30:duration=3 -f lavfi -i anullsrc=r=44100:cl=stereo -vf "drawbox=x=0:y=0:w=120:h=1080:color=yellow:t=fill" $x264 -c:a aac -t 3 $out/outro_wide_silent.mp4
# a phone clip stored lying down with a rotation flag: upright it is green on top, blue below; no sound
ffmpeg -loglevel error -y -f lavfi -i color=blue:size=1080x1920:rate=30:duration=2 -vf "drawbox=x=0:y=0:w=1080:h=640:color=green:t=fill,transpose=1" $x264 /tmp/lying.mp4
ffmpeg -loglevel error -y -display_rotation 90 -i /tmp/lying.mp4 -c copy $out/intro_turned.mp4
ffmpeg -loglevel error -y -f lavfi -i sine=frequency=600:sample_rate=44100:duration=8 -c:a aac $out/music.m4a
ffmpeg -loglevel error -y -i $out/intro_turned.mp4 -frames:v 1 /tmp/turned_as_players_show_it.png
