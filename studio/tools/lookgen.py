# Generator LUT preset musiman Omen Trip. Semua operasi di ruang Oklab/linear, input & output sRGB.
import sys; sys.path.insert(0,'.')
from colorlib import *
N=33
def lin2oklab(l):
    M1=np.array([[0.4122214708,0.5363325363,0.0514459929],[0.2119034982,0.6806995451,0.1073969566],[0.0883024619,0.2817188376,0.6299787005]])
    M2=np.array([[0.2104542553,0.7936177850,-0.0040720468],[1.9779984951,-2.4285922050,0.4505937099],[0.0259040371,0.7827717662,-0.8086757660]])
    return np.cbrt(np.clip(l,0,None)@M1.T)@M2.T
def oklab2lin(o):
    M2i=np.array([[1,0.3963377774,0.2158037573],[1,-0.1055613458,-0.0638541728],[1,-0.0894841775,-1.2914855480]])
    M1i=np.array([[4.0767416621,-3.3077115913,0.2309699292],[-1.2684380046,2.6097574011,-0.3413193965],[-0.0041960863,-0.7034186147,1.7076147010]])
    return ((o@M2i.T)**3)@M1i.T
def lattice():
    g=np.linspace(0,1,N); b,gg,r=np.meshgrid(g,g,g,indexing='ij'); return np.stack([r,gg,b],-1).reshape(-1,3)
class Look:
    def __init__(s,rgb): s.lab=lin2oklab(srgb2lin(rgb)); s.rgb0=rgb
    @property
    def L(s): return s.lab[:,0]
    def C(s): return np.hypot(s.lab[:,1],s.lab[:,2])
    def h(s): return np.degrees(np.arctan2(s.lab[:,2],s.lab[:,1]))%360
    def skin(s):  # kulit: hue Oklab ~ 35-80 derajat, kroma sedang, tidak terlalu gelap
        h=s.h(); C=s.C()
        w=np.exp(-((((h-58+180)%360)-180)/22)**2)*np.clip((C-0.02)/0.04,0,1)*np.clip((0.12-C)/0.06+1,0,1)*np.clip((s.L-0.35)/0.15,0,1)
        return np.clip(w,0,1)
    def wb(s,temp=0,tint=0,protect=0.5):   # di Oklab: geser b (biru-kuning) dan a (hijau-magenta)
        p=1-protect*s.skin(); s.lab[:,2]+=temp*0.02*p; s.lab[:,1]+=tint*0.02*p
    def tone(s,black=0.0,white=1.0,contrast=0.0,pivot=0.55,shoulder=0.0,gamma=1.0):
        L=np.clip(s.L,0,1)**gamma
        L=L+contrast*(L*L*(3-2*L)-L)                        # kurva S
        if shoulder: L=np.where(L>1-shoulder, 1-shoulder+shoulder*np.tanh((L-(1-shoulder))/shoulder), L)  # roll-off highlight
        s.lab[:,0]=black+(white-black)*L
    def sat(s,k=1.0,skin_keep=0.7,hi_mute=0.0):
        C=s.C(); f=k+(1-k)*skin_keep*s.skin()
        if hi_mute: f=f/(1+hi_mute*np.clip(C/0.15,0,None)**2)
        s.lab[:,1:]*=f[:,None]
    def hue_shift(s,center,width,deg,sat=1.0,light=0.0):
        h=s.h(); d=((h-center+180)%360)-180; w=np.exp(-(d/width)**2)*(1-0.8*s.skin())
        a=np.radians(deg*w); ca,sa=np.cos(a),np.sin(a); A,B=s.lab[:,1].copy(),s.lab[:,2].copy()
        s.lab[:,1]=A*ca-B*sa; s.lab[:,2]=A*sa+B*ca
        s.lab[:,1:]*=(1+(sat-1)*w)[:,None]; s.lab[:,0]+=light*w*np.clip(s.C()/0.08,0,1)
    def split(s,sh=(0,0),hi=(0,0),mid=(0,0),balance=0.0):   # (a,b) offset Oklab
        L=np.clip(s.L+balance,0,1); ws=(1-L)**2; wh=L**2; wm=np.clip(1-ws-wh,0,1); p=1-0.6*s.skin()
        for (a,b),w in ((sh,ws),(hi,wh),(mid,wm)): s.lab[:,1]+=a*w*p; s.lab[:,2]+=b*w*p
    def chroma_limit(s,maxC=0.2):
        C=s.C(); f=np.where(C>1e-6, maxC*np.tanh(C/maxC)/np.maximum(C,1e-6),1); s.lab[:,1:]*=f[:,None]
    def out(s): return np.clip(lin2srgb(np.clip(oklab2lin(s.lab),0,1)),0,1)

def sakura(x):
    l=Look(x); l.tone(black=0.04,white=0.98,contrast=-0.1,shoulder=0.12); l.wb(temp=0.15,tint=0.35)
    l.hue_shift(130,40,-12,sat=0.8)          # hijau sedikit ke kuning, diredam
    l.hue_shift(0,25,0,sat=1.15,light=0.03)  # pink/merah muda lebih hidup
    l.split(hi=(0.012,0.004),sh=(0.004,-0.008)); l.sat(0.95); return l.out()
def summer(x):
    l=Look(x); l.tone(black=0.0,white=1.0,contrast=0.18,shoulder=0.08); l.wb(temp=0.1)
    l.hue_shift(135,40,-6,sat=1.2); l.hue_shift(245,35,-4,sat=1.15,light=-0.03); l.sat(1.12,hi_mute=0.15); l.chroma_limit(0.24); return l.out()
def momiji(x):
    l=Look(x); l.tone(black=0.02,white=0.99,contrast=0.15,shoulder=0.1); l.wb(temp=0.6,tint=0.08)
    l.hue_shift(30,30,-8,sat=1.25)            # oranye ke merah maple
    l.hue_shift(100,35,-25,sat=1.1)           # kuning-hijau ke amber
    l.hue_shift(145,35,-20,sat=0.7)           # hijau diredam ke zaitun
    l.split(hi=(0.006,0.018),sh=(0.004,-0.004)); l.sat(1.05,hi_mute=0.1); l.chroma_limit(0.23); return l.out()
def kyoto(x):
    l=Look(x); l.tone(black=0.05,white=0.95,contrast=0.22,shoulder=0.15); l.wb(temp=0.25)
    l.sat(0.78,hi_mute=0.2); l.hue_shift(140,45,-10,sat=0.75)
    l.split(sh=(-0.008,-0.006),hi=(0.004,0.014),mid=(0.002,0.006)); return l.out()
def tokyo_night(x):
    l=Look(x); l.tone(black=0.03,white=0.97,contrast=0.12,shoulder=0.2,gamma=1.05); l.wb(temp=-0.3)
    l.split(sh=(-0.006,-0.03),mid=(0.0,-0.006)); l.sat(1.0,hi_mute=0.35); l.hue_shift(320,35,-8,sat=1.05); l.chroma_limit(0.19); return l.out()
def film(x):
    l=Look(x); l.tone(black=0.06,white=0.94,contrast=0.15,shoulder=0.18)
    l.hue_shift(140,40,18,sat=0.85)           # hijau ke toska khas film
    l.hue_shift(25,25,-5,sat=1.05); l.hue_shift(240,35,-8,sat=0.9)
    l.split(sh=(-0.01,-0.004),hi=(0.004,0.012)); l.sat(0.88); return l.out()
def portrait(x):
    l=Look(x); l.tone(black=0.015,white=0.985,contrast=0.08,shoulder=0.1); l.wb(temp=0.08)
    l.sat(0.95,skin_keep=1.0); l.hue_shift(55,20,0,sat=1.0,light=0.015); return l.out()
def natural(x):
    l=Look(x); l.tone(black=0.0,white=1.0,contrast=0.06,shoulder=0.06); l.sat(1.05,hi_mute=0.1); return l.out()
def fuji(x):
    l=Look(x); l.tone(black=0.07,white=0.97,contrast=-0.06,shoulder=0.14,gamma=0.95); l.wb(temp=-0.35,tint=0.05)
    l.hue_shift(240,40,-10,sat=0.85,light=0.03); l.sat(0.82,hi_mute=0.2); l.split(sh=(-0.002,-0.02),hi=(0.004,-0.004)); return l.out()
LOOKS={'sakura-spring':('Sakura Spring',sakura),'japanese-summer':('Japanese Summer',summer),'momiji-autumn':('Momiji Autumn',momiji),
 'kyoto-cinematic':('Kyoto Cinematic',kyoto),'tokyo-night':('Tokyo Night',tokyo_night),'japanese-film':('Japanese Film',film),
 'clean-portrait':('Clean Portrait',portrait),'natural-travel':('Natural Travel',natural),'mount-fuji-dream':('Mount Fuji Dream',fuji)}
if __name__=='__main__':
    lat=lattice()
    # identitas Look (tanpa operasi) harus mendekati identitas
    print('roundtrip err',float(np.abs(Look(lat).out()-lat).max()))
    for k,(name,f) in LOOKS.items():
        o=f(lat.copy()).reshape(N,N,N,3)
        for ax in range(3): sm=float(np.abs(np.diff(o,2,axis=ax)).max())
        write_cube(f'out/{k}.cube',o,name,['Omen Trip Photo Studio. Dirancang mandiri (bukan dari foto referensi). Input dan output sRGB, urutan R tercepat.'])
        print(k,'ok smooth2',round(sm,3))
