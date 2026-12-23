import json, subprocess, sys, glob, os, struct, math
def run(*a): return subprocess.run(a, capture_output=True, check=True).stdout
def dominant(path, start, length):
    raw = run('ffmpeg','-loglevel','error','-ss',str(start),'-t',str(length),'-i',path,'-ac','1','-ar','16000','-f','s16le','-')
    n = len(raw)//2
    if n < 800: return 'no sound'
    x = struct.unpack('<%dh' % n, raw[:n*2])
    if max(abs(v) for v in x) < 200: return 'silent'
    best = max((abs(sum(v*complex(math.cos(-2*math.pi*f*i/16000), math.sin(-2*math.pi*f*i/16000)) for i, v in enumerate(x[:4000]))), f) for f in (300, 600, 1000))
    return '%d Hz' % best[1]
for p in sorted(glob.glob('out/*.mp4')):
    j = json.loads(run('ffprobe','-v','error','-count_frames','-show_streams','-show_format','-of','json',p))
    v = [s for s in j['streams'] if s['codec_type']=='video'][0]
    a = [s for s in j['streams'] if s['codec_type']=='audio']
    dur = float(j['format']['duration'])
    print(os.path.basename(p), 'dur=%.2f frames=%s %sx%s fps=%s size=%dKB audio=%s' % (dur, v['nb_read_frames'], v['width'], v['height'], v['avg_frame_rate'], int(j['format']['size'])//1024, a[0]['sample_rate'] if a else 'none'))
    if a:
        print('    sound each second:', [dominant(p, t+0.35, 0.3) for t in range(int(dur))])
    # one frame at 1 s, mid video, and 1 s before the end, side by side
    times = [1.0, dur/2, dur-1.0]
    parts = []
    for i, t in enumerate(times):
        f = '/tmp/%s_%d.png' % (os.path.basename(p)[:-4], i)
        run('ffmpeg','-loglevel','error','-y','-ss','%.2f' % t,'-i',p,'-frames:v','1','-vf','scale=270:480',f); parts.append(f)
    run('ffmpeg','-loglevel','error','-y','-i',parts[0],'-i',parts[1],'-i',parts[2],'-filter_complex','hstack=inputs=3','sheet_%s.png' % os.path.basename(p)[:-4])
run('bash','-c','ffmpeg -loglevel error -y %s -filter_complex vstack=inputs=%d -q:v 4 results/sheet.jpg' % (' '.join('-i '+f for f in sorted(glob.glob('sheet_*.png'))), len(glob.glob('sheet_*.png'))))
