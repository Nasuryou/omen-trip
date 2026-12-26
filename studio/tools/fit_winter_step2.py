import sys, json; sys.path.insert(0,'.')
from colorlib import *
import scipy.sparse as sp, scipy.sparse.linalg as spl
E=load('ref/a.jpg',960); O=load('ref/b.jpg',960); H,W=O.shape[:2]
lut0=read_cube('ref/supplied.cube'); N=33
fit=json.load(open('out/winter_fit.json')); A_V,S_V=fit['vignette_amount'],fit['vignette_start']
yy,xx=np.mgrid[0:H,0:W]; r=np.hypot((xx+.5)/W*2-1,(yy+.5)/H*2-1)/np.sqrt(2)
def sm(s,r): t=np.clip((r-s)/(1-s),0,1); return t*t*(3-2*t)
g=1-A_V*sm(S_V,r)
T=lin2srgb(srgb2lin(E)/g[...,None])            # target tanpa vignette
rng=np.random.default_rng(7); idx=rng.permutation(H*W); ntr=int(len(idx)*0.8); tr,ho=idx[:ntr:3],idx[ntr:]
Of=O.reshape(-1,3); Tf=T.reshape(-1,3); Ef=E.reshape(-1,3); rf=r.ravel()
LW=np.array([0.2126,0.7152,0.0722])
# --- model global: out = curve_c(Y) + K (in - Y)
K_BINS=24
def basis(Y):  # hat functions on luma
    x=np.clip(Y,0,1)*(K_BINS-1); i=np.minimum(np.floor(x).astype(int),K_BINS-2); f=x-i
    B=np.zeros((len(Y),K_BINS)); B[np.arange(len(Y)),i]=1-f; B[np.arange(len(Y)),i+1]=f; return B
Yi=Of[tr]@LW; C=Of[tr]-Yi[:,None]; B=basis(Yi)
D2=np.diff(np.eye(K_BINS),2,axis=0)
# kurva per kanal dulu (dengan K = kappa*I), lalu koreksi kecil Delta dengan ridge kuat
Xc=np.hstack([B,C])  # sementara
coefs=[];
# kappa: proyeksi kroma target ke kroma input
Tc=Tf[tr]-(Tf[tr]@LW)[:,None]
kappa=float((C*Tc).sum()/(C*C).sum())
reg=3.0*D2.T@D2*len(Yi)/1000
curves=np.array([np.linalg.solve(B.T@B+reg+1e-6*np.eye(K_BINS), B.T@(Tf[tr][:,c]-kappa*C[:,c])) for c in range(3)])
R=Tf[tr]-B@curves.T-kappa*C
lam=0.5*len(Yi)*np.mean(np.sum(C*C,1))
Delta=np.linalg.solve(C.T@C+lam*np.eye(3), C.T@R).T
Kmat=kappa*np.eye(3)+Delta
print('kappa',round(kappa,3))
print('K matrix (kroma):\n',Kmat.round(3))
print('kurva per kanal (Y=0,.25,.5,.75,1):',[[round(float(np.interp(y,np.linspace(0,1,K_BINS),curves[c])),3) for y in (0,.25,.5,.75,1)] for c in range(3)])
def model(rgb):
    Y=rgb@LW; Cin=rgb-Y[...,None]; mag=np.sqrt((Cin**2).sum(-1,keepdims=True))
    k=0.88+(kappa-0.88)*np.exp(-(mag/0.12)**2)      # warna pucat ikut referensi, warna jenuh diredam
    out=np.stack([np.interp(Y,np.linspace(0,1,K_BINS),curves[c]) for c in range(3)],-1)+(Cin@(Kmat/kappa).T)*k
    return np.clip(out,0,1)
g1=np.linspace(0,1,N); bb,gg,rr=np.meshgrid(g1,g1,g1,indexing='ij'); lat=np.stack([rr,gg,bb],-1)
x0=model(lat.reshape(-1,3))
# --- LS refine around model prior
def weights(px):
    x=np.clip(px,0,1)*(N-1); i0=np.minimum(np.floor(x).astype(int),N-2); f=x-i0; n=len(px); ar=np.arange(n); R=[];Cc=[];V=[]
    for db in (0,1):
        for dg in (0,1):
            for dr in (0,1):
                w=(f[:,0] if dr else 1-f[:,0])*(f[:,1] if dg else 1-f[:,1])*(f[:,2] if db else 1-f[:,2])
                R.append(ar);Cc.append(((i0[:,2]+db)*N+(i0[:,1]+dg))*N+(i0[:,0]+dr));V.append(w)
    return sp.csr_matrix((np.concatenate(V),(np.concatenate(R),np.concatenate(Cc))),shape=(n,N**3))
def lap():
    I=[];J=[];V=[];k=0
    nid=lambda b,g,r_:(b*N+g)*N+r_
    for ax in range(3):
        for b in range(N):
            for g_ in range(N):
                for r_ in range(N):
                    c=[b,g_,r_]
                    if c[ax] in (0,N-1): continue
                    lo=c.copy();lo[ax]-=1;hi=c.copy();hi[ax]+=1
                    I+=[k]*3;J+=[nid(*lo),nid(*c),nid(*hi)];V+=[1,-2,1];k+=1
    return sp.csr_matrix((V,(I,J)),shape=(k,N**3))
A=weights(Of[tr]); D=lap()
# halus terhadap residu (x - x0): data mengoreksi model, model mengisi daerah tanpa data
lam_s,lam_0=4.0,0.05
M=(A.T@A+lam_s*(D.T@D)+lam_0*sp.identity(N**3)).tocsc(); solve=spl.factorized(M)
X2=np.stack([x0[:,c]+solve(A.T@(Tf[tr][:,c]-A@x0[:,c])) for c in range(3)],1)
lut=np.clip(X2,0,1).reshape(N,N,N,3)
def ev(l,sel,vig=True):
    P=apply_lut(Of[sel],l)
    if vig: P=lin2srgb(srgb2lin(P)*(1-A_V*sm(S_V,rf[sel]))[:,None])
    return metrics(P,Ef[sel])
print('holdout: LUT diberikan',ev(lut0,ho,False)); CHK=1
print('holdout: model global saja + vignette',ev(model(lat.reshape(-1,3)).reshape(N,N,N,3),ho))
print('holdout: LUT final + vignette',ev(lut,ho)); print('holdout: LUT final tanpa vignette',ev(lut,ho,False))
for ax in range(3): print('2nd diff max ax',ax,round(float(np.abs(np.diff(lut,2,axis=ax)).max()),4))
chart=np.array([[.8,.2,.2],[.2,.7,.2],[.2,.3,.85],[.9,.75,.2],[.85,.6,.5],[.6,.4,.3],[.95,.95,.95],[.05,.05,.05],[.5,.5,.5],[.3,.5,.1]])
for c,y in zip(chart,apply_lut(chart,lut)): print('kartu',np.round(c,2),'->',np.round(y,3))
np.save('out/winter_lut2.npy',lut)
write_cube('out/japanese-winter-soft-icy-blue.cube',lut,'Japanese Winter Soft Icy Blue',
  ['Omen Trip Photo Studio. Input dan output sRGB (gamma terenkode), urutan R tercepat.',
   'Diturunkan dari LUT 33 yang diberikan + pencocokan numerik ke sepasang foto referensi',
   '(kuadrat terkecil dengan regularisasi kehalusan; model kurva nada + matriks kroma mengisi warna di luar data).',
   'Bukan preset komersial asli; tidak ada metadata yang menyebut sumbernya.',
   'Pasangkan dengan vignette %.0f (bentuk: mulai %.2f) untuk mendekati foto referensi.'%(-A_V/0.6*100,S_V)])
