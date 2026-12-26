import numpy as np
from PIL import Image
def load(p, maxside=None):
    im=Image.open(p).convert('RGB')
    if maxside:
        s=maxside/max(im.size)
        if s<1: im=im.resize((round(im.size[0]*s),round(im.size[1]*s)),Image.LANCZOS)
    return np.asarray(im).astype(np.float64)/255
def read_cube(p):
    n=None; vals=[]
    for line in open(p):
        t=line.strip()
        if not t or t.startswith('#'): continue
        if t.startswith('LUT_3D_SIZE'): n=int(t.split()[1]); continue
        if t[0].isalpha(): continue
        vals.append([float(x) for x in t.split()])
    a=np.array(vals); assert len(a)==n**3
    # cube order: R fastest -> index [b][g][r]
    return a.reshape(n,n,n,3)  # [b,g,r,ch]
def write_cube(p, lut, title, comments=()):
    n=lut.shape[0]
    with open(p,'w') as f:
        f.write(f'TITLE "{title}"\n')
        for c in comments: f.write(f'# {c}\n')
        f.write(f'LUT_3D_SIZE {n}\nDOMAIN_MIN 0 0 0\nDOMAIN_MAX 1 1 1\n')
        for row in np.clip(lut.reshape(-1,3),0,1): f.write('%.4f %.4f %.4f\n'%tuple(row))
def apply_lut(img, lut):
    n=lut.shape[0]; x=np.clip(img,0,1)*(n-1)
    i0=np.minimum(np.floor(x).astype(int),n-2); f=x-i0
    r0,g0,b0=i0[...,0],i0[...,1],i0[...,2]; fr,fg,fb=f[...,0:1],f[...,1:2],f[...,2:3]
    out=0
    for db in (0,1):
        for dg in (0,1):
            for dr in (0,1):
                w=(fr if dr else 1-fr)*(fg if dg else 1-fg)*(fb if db else 1-fb)
                out=out+w*lut[b0+db,g0+dg,r0+dr]
    return out
def srgb2lin(c): return np.where(c<=0.04045,c/12.92,((c+0.055)/1.055)**2.4)
def lin2srgb(c): c=np.clip(c,0,None); return np.where(c<=0.0031308,c*12.92,1.055*c**(1/2.4)-0.055)
def rgb2lab(rgb):
    l=srgb2lin(rgb); M=np.array([[0.4124564,0.3575761,0.1804375],[0.2126729,0.7151522,0.0721750],[0.0193339,0.1191920,0.9503041]])
    xyz=l@M.T/np.array([0.95047,1.0,1.08883])
    f=np.where(xyz>216/24389,np.cbrt(xyz),(24389/27*xyz+16)/116)
    return np.stack([116*f[...,1]-16,500*(f[...,0]-f[...,1]),200*(f[...,1]-f[...,2])],-1)
def de2000(lab1,lab2):
    L1,a1,b1=np.moveaxis(lab1,-1,0); L2,a2,b2=np.moveaxis(lab2,-1,0)
    C1=np.hypot(a1,b1); C2=np.hypot(a2,b2); Cb=(C1+C2)/2
    G=0.5*(1-np.sqrt(Cb**7/(Cb**7+25**7))); a1p=(1+G)*a1; a2p=(1+G)*a2
    C1p=np.hypot(a1p,b1); C2p=np.hypot(a2p,b2)
    h1p=np.degrees(np.arctan2(b1,a1p))%360; h2p=np.degrees(np.arctan2(b2,a2p))%360
    dLp=L2-L1; dCp=C2p-C1p
    dh=h2p-h1p; dh=np.where(dh>180,dh-360,np.where(dh<-180,dh+360,dh)); dh=np.where(C1p*C2p==0,0,dh)
    dHp=2*np.sqrt(C1p*C2p)*np.sin(np.radians(dh/2))
    Lbp=(L1+L2)/2; Cbp=(C1p+C2p)/2
    hs=h1p+h2p; hbp=np.where(np.abs(h1p-h2p)>180,(hs+360)/2,hs/2); hbp=np.where(C1p*C2p==0,hs,hbp)
    T=1-0.17*np.cos(np.radians(hbp-30))+0.24*np.cos(np.radians(2*hbp))+0.32*np.cos(np.radians(3*hbp+6))-0.20*np.cos(np.radians(4*hbp-63))
    dth=30*np.exp(-((hbp-275)/25)**2); Rc=2*np.sqrt(Cbp**7/(Cbp**7+25**7))
    Sl=1+0.015*(Lbp-50)**2/np.sqrt(20+(Lbp-50)**2); Sc=1+0.045*Cbp; Sh=1+0.015*Cbp*T; Rt=-np.sin(np.radians(2*dth))*Rc
    return np.sqrt((dLp/Sl)**2+(dCp/Sc)**2+(dHp/Sh)**2+Rt*(dCp/Sc)*(dHp/Sh))
def metrics(a,b,mask=None):
    if mask is not None: a=a[mask]; b=b[mask]
    rmse=np.sqrt(np.mean((a-b)**2))*255
    de=de2000(rgb2lab(a),rgb2lab(b))
    return dict(rmse255=round(float(rmse),2), dE00_mean=round(float(de.mean()),2), dE00_p95=round(float(np.percentile(de,95)),2))
