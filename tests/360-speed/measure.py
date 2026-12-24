# Reads the picture numbers in a finished 360 video and says how fast each part plays. measure.py video.mp4 [slow speed] [slow seconds] [video seconds]
import subprocess,sys
v=sys.argv[1]; want=[float(x) for x in sys.argv[2:5]]
raw=subprocess.run(['ffmpeg','-loglevel','error','-i',v,'-vf','scale=36:72:flags=area,format=gray','-fps_mode','passthrough','-f','rawvideo','-'],capture_output=True,check=True).stdout
n=len(raw)//(36*72); idx=[]; bad=0
for f in range(n):
    px=raw[f*36*72:(f+1)*36*72]; c=[1 if px[(r*9+4)*36+q*9+4]>128 else 0 for r in range(8) for q in range(4)]
    if c[:4]!=[1,0,0,1]: c=c[::-1]
    b,inv=c[4:15],c[15:26]
    if c[:4]!=[1,0,0,1] or any(x==y for x,y in zip(b,inv)): bad+=1; idx.append(None); continue
    idx.append(sum(x<<k for k,x in enumerate(b)))
dur=float(subprocess.run(['ffprobe','-v','error','-select_streams','v','-show_entries','stream=duration','-of','csv=p=0',v],capture_output=True,text=True).stdout.strip().split('\n')[0].strip(','))
ok=[i for i,x in enumerate(idx) if x is not None]
print(f'  {n} pictures, {dur:.2f} s, unreadable {bad}')
if len(ok)<n*0.95: print('  FAIL: numbers cannot be read'); sys.exit(1)
sp=[]; W=8
for i in range(n):
    a,b=max(0,i-W//2),min(n-1,i+W//2)
    while idx[a] is None: a+=1
    while idx[b] is None: b-=1
    sp.append((idx[b]-idx[a])/59.94/((b-a)/30) if b>a else 0)
mid=(min(sp[10:-10])+max(sp[10:-10]))/2; parts=[]
for i,s in enumerate(sp):
    slow=s<mid and max(sp[10:-10])-min(sp[10:-10])>0.25
    if parts and parts[-1][0]==slow: parts[-1][2]=i
    else: parts.append([slow,i,i])
parts=[p for p in parts if p[2]-p[1]>=6]; slowlen=0; slowsp=None
for slow,a,b in parts:
    A,B=a+4 if a else a,b-4 if b<n-1 else b
    while idx[A] is None: A+=1
    while idx[B] is None: B-=1
    s=(idx[B]-idx[A])/59.94/((B-A)/30); u=len({x for x in idx[A:B+1] if x is not None})
    if slow: slowlen+=(b-a+1)/30; slowsp=s
    print(f'  {"SLOW  " if slow else "normal"} {a/30:5.1f} s to {(b+1)/30:5.1f} s  plays at {s:.2f}x  ({u} different pictures of {B-A+1})')
print(f'  uses the recording from {idx[ok[0]]/59.94:.2f} s to {idx[ok[-1]]/59.94:.2f} s')
if want:
    good=slowsp is not None and abs(slowsp-want[0])<0.03 and abs(slowlen-want[1])<0.4 and abs(dur-want[2])<0.15
    print('  '+('PASS' if good else 'FAIL')+f': expected {want[1]:.1f} s at {want[0]:.2f}x in a {want[2]:.0f} s video'); sys.exit(0 if good else 1)
