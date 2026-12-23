import http.server,socketserver,threading,json,time,sys,socket,re,os
model=sys.argv[1]; quirk=sys.argv[2]; num=int(re.search(r'\d+',model)[0])
S=dict(stream=False,webcam=0,rec=False,group=1000 if quirk!='photo' else 1001,files=['GX010001.MP4'],t=time.time(),calls=[],stuck=quirk in('stuck','dead'),busy=0,late=quirk=='late')
if quirk=='leftrec': S['rec']=True
ts=open(sys.argv[3],'rb').read(); clip=os.urandom(6_000_000)
def sender():
    u=socket.socket(socket.AF_INET,socket.SOCK_DGRAM); i=0; chunk=1316*32
    while True:
        on=S['stream'] or S['webcam']>=2
        if quirk=='novf' and S['stream']: on=False
        if on:
            for k in range(0,chunk,1316):
                d=ts[i+k:i+k+1316]
                if d: u.sendto(d,('127.0.0.1',8554))
            i=i+chunk
            if i>=len(ts): i=0
        time.sleep(0.033)
class H(http.server.BaseHTTPRequestHandler):
    def log_message(s,*a): pass
    def out(s,o,code=200):
        b=o if isinstance(o,bytes) else json.dumps(o).encode(); s.send_response(code); s.send_header('Content-Length',str(len(b))); s.end_headers(); s.wfile.write(b)
    def do_GET(s):
        p=s.path; q=p.split('?')[0]
        if 'keep_alive' not in p: S['calls'].append(('%.2f'%(time.time()-S['t']),p.replace('/gopro/','')))
        if q.endswith('/info') and 'client' not in q: return s.out({'model_name':model,'serial_number':'C123','firmware_version':'H.02.32'})
        if q.endswith('camera/state'): return s.out({'status':{'96':S['group'],'70':90,'33':2 if quirk=='nocard' else 0,'54':50_000_000,'6':0,'8':int(time.time()<S['busy']),'10':int(S['rec'])},'settings':{'2':9,'3':5}})
        if q.endswith('webcam/status'): return s.out({'status':S['webcam'],'error':0})
        if q.endswith('webcam/start'):
            if S['rec']: return s.out({'error':7})
            S['webcam']=2; S['stream']=False; return s.out({'error':0})
        if q.endswith('webcam/preview'): S['webcam']=3; return s.out({'error':0})
        if q.endswith('webcam/stop'): S['webcam']=min(S['webcam'],1); return s.out({'error':0})
        if q.endswith('webcam/exit'): S['webcam']=0; return s.out({'error':0})
        if q.endswith('stream/start'):
            if S['webcam']: return s.out({},409)
            S['stream']=True; return s.out({})
        if q.endswith('stream/stop'): S['stream']=False; return s.out({})
        if q.endswith('set_group'): S['group']=int(p.split('id=')[1]); return s.out({})
        if q.endswith('control/wired_usb'):
            if 'p=0' in p and quirk=='stuck': S['stuck']=False
            return s.out({})
        if q.endswith('shutter/start'):
            if S['stuck'] or S['rec']: return s.out({},500)
            if quirk=='busy' and not S['busy']: S['busy']=time.time()+3
            if time.time()<S['busy']: return s.out({},500)
            if quirk=='nocard': return s.out({},500)
            if S['webcam'] or S['group']!=1000: return s.out({},409)
            if quirk=='refuse' and S['stream']: return s.out({},500)
            time.sleep(.47); S['rec']=True
            if S['late']: S['late']=False; time.sleep(7)      # it records, but its answer comes too late
            if num<12 or quirk=='dies': S['stream']=False
            return s.out({})
        if q.endswith('shutter/stop'):
            if S['rec']: S['rec']=False; S['files'].append('GX01%04d.MP4'%(len(S['files'])+1))
            if quirk=='diesafter': S['stream']=False
            return s.out({})
        if q.endswith('media/list'): return s.out({'media':[{'d':'100GOPRO','fs':[{'n':f,'cre':str(1000+i)} for i,f in enumerate(S['files'])]}]})
        if q.startswith('/videos'): return s.out(clip)
        if q=='/calls': return s.out(S['calls'])
        s.out({})
class T(socketserver.ThreadingMixIn,http.server.HTTPServer): allow_reuse_address=True; daemon_threads=True
threading.Thread(target=sender,daemon=True).start(); T(('127.0.0.1',8080),H).serve_forever()
