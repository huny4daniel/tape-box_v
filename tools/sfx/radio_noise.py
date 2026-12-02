"""라디오 잡음 (F-23.22): 방송 시간이 아닌 채널에 깔리는 소리 세 가지를 코드로 만든다 (녹음이 아니라 라이선스 걱정 없음).
쓰는 법: python tools/sfx/radio_noise.py sfx
  a 거친 치지직 / b 부드러운 쉬익 / c 지지직 끊김 — 8초, 끝과 처음을 겹쳐 되풀이해도 이음매가 안 들린다.
mp3는 앞뒤에 빈 틈이 붙어 되풀이할 때 끊겨 들려서 WAV로 둔다 (22.05kHz 모노)
"""
import numpy as np, scipy.signal as S, wave, sys, os
sr=22050; dur=8.0; n=int(sr*dur); rng=np.random.default_rng(7)
out=sys.argv[1]
def bp(x,lo,hi,o=2): b,a=S.butter(o,[lo/(sr/2),hi/(sr/2)],'band'); return S.lfilter(b,a,x)
def lp(x,f,o=2): b,a=S.butter(o,f/(sr/2)); return S.lfilter(b,a,x)
def norm(x,peak=0.5): return x/np.max(np.abs(x))*peak
def loopable(x,fade=int(0.5*sr)):
    # 앞뒤를 겹쳐 이어 붙여도 이음매가 안 들리게
    y=x[fade:].copy(); w=np.linspace(0,1,fade); y[-fade:]=y[-fade:]*(1-w)+x[:fade]*w; return y
t=np.arange(n)/sr
w=rng.standard_normal(n)
# A 거친 치지직: 중고역 대역 잡음 + 빠른 크기 흔들림 + 탁탁 튀는 소리
a=bp(w,800,7000)*(0.75+0.25*lp(rng.standard_normal(n),12)*3)
cr=np.zeros(n); idx=rng.choice(n,int(dur*40),replace=False); cr[idx]=rng.standard_normal(len(idx))*6; cr=bp(cr,1500,9000)
A=norm(a+cr)
# B 부드러운 쉬익: 낮게 깎은 분홍빛 잡음, 천천히 숨쉬듯
b=lp(np.cumsum(w)*0.02 - lp(np.cumsum(w)*0.02,30),4000)+lp(w,3000)*0.6
b=b*(0.85+0.15*np.sin(2*np.pi*0.25*t))
B=norm(b)
# C 지지직 끊김: 쉬익 바탕 + 가끔 뭉개진 방송 소리처럼 웅웅거리다 끊김
c=bp(w,500,6000)*0.7
env=(lp(rng.standard_normal(n),3)>0.05).astype(float); env=lp(env,20)
tone=np.sin(2*np.pi*(300+80*np.sin(2*np.pi*0.7*t))*t)*bp(rng.standard_normal(n),200,1200)*2
c=c+tone*env*0.5+bp(w,2000,8000)*env*0.6
C=norm(c)
for name,x in (('a',A),('b',B),('c',C)):
    y=loopable(x); y=(y*32767).astype(np.int16)
    with wave.open(os.path.join(out,f'radio-noise-{name}.wav'),'wb') as f:
        f.setnchannels(1); f.setsampwidth(2); f.setframerate(sr); f.writeframes(y.tobytes())
print('ok')
