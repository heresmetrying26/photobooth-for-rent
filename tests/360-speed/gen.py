# Upright 1080x1920 picture of 4 x 8 blocks: the number of the picture in black and white (11 bits, then the same bits inverted), stored on its side like a GoPro on the arm
import cv2,numpy as np,subprocess
p=subprocess.Popen(['ffmpeg','-y','-loglevel','error','-f','rawvideo','-pix_fmt','gray','-s','1920x1080','-r','60000/1001','-i','-','-c:v','libx265','-x265-params','log-level=error:bframes=0:keyint=30','-crf','22','-pix_fmt','yuv420p','-tag:v','hvc1','flat.mp4'],stdin=subprocess.PIPE)
for i in range(1200):
    b=[(i>>k)&1 for k in range(11)]; cells=[1,0,0,1]+b+[1-x for x in b]+[1,0]+[0,0,0,0]   # first row: mark for "up"
    g=np.array(cells,np.uint8).reshape(8,4)*200+25
    up=cv2.resize(g,(1080,1920),interpolation=cv2.INTER_NEAREST)
    p.stdin.write(cv2.rotate(up,cv2.ROTATE_90_CLOCKWISE).tobytes())
p.stdin.close(); assert p.wait()==0
subprocess.check_call(['ffmpeg','-y','-loglevel','error','-display_rotation:v:0','90','-i','flat.mp4','-c','copy','timecode.mp4'])
