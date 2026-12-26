import sys, json; sys.path.insert(0,'.')
from colorlib import *
import scipy.sparse as sp, scipy.sparse.linalg as spl
E=load('ref/a.jpg',960); O=load('ref/b.jpg',960); H,W=O.shape[:2]
lut0=read_cube('ref/supplied.cube'); N=lut0.shape[0]
yy,xx=np.mgrid[0:H,0:W]
r=np.hypot((xx+.5)/W*2-1,(yy+.5)/H*2-1)/np.sqrt(2)   # 0 tengah, 1 sudut (sama dengan engine)
rng=np.random.default_rng(7); idx=rng.permutation(H*W); ntr=int(len(idx)*0.8)
tr,ho=idx[:ntr:3],idx[ntr:]
Of=O.reshape(-1,3); Ef=E.reshape(-1,3); rf=r.ravel()
def smooth(s,r): t=np.clip((r-s)/(1-s),0,1); return t*t*(3-2*t)
def weights(px):
    x=np.clip(px,0,1)*(N-1); i0=np.minimum(np.floor(x).astype(int),N-2); f=x-i0
    rows=[];cols=[];vals=[]
    n=len(px); ar=np.arange(n)
    for db in (0,1):
        for dg in (0,1):
            for dr in (0,1):
                w=(f[:,0] if dr else 1-f[:,0])*(f[:,1] if dg else 1-f[:,1])*(f[:,2] if db else 1-f[:,2])
                node=((i0[:,2]+db)*N+(i0[:,1]+dg))*N+(i0[:,0]+dr)
                rows.append(ar);cols.append(node);vals.append(w)
    return sp.csr_matrix((np.concatenate(vals),(np.concatenate(rows),np.concatenate(cols))),shape=(n,N**3))
def lap():
    I=[];J=[];V=[]
    def nid(b,g,r_): return (b*N+g)*N+r_
    k=0
    for ax in range(3):
        for b in range(N):
            for g in range(N):
                for r_ in range(N):
                    c=[b,g,r_]
                    if c[ax]==0 or c[ax]==N-1: continue
                    lo=c.copy();lo[ax]-=1;hi=c.copy();hi[ax]+=1
                    I+= [k,k,k]; J+=[nid(*lo),nid(*c),nid(*hi)]; V+=[1,-2,1]; k+=1
    return sp.csr_matrix((V,(I,J)),shape=(k,N**3))
A=weights(Of[tr]); D=lap(); x0=lut0.reshape(-1,3)
def apply_vig(img_srgb,a,s,rr): g=1-a*smooth(s,rr); return lin2srgb(srgb2lin(img_srgb)*g[...,None])
def unapply_vig(img_srgb,a,s,rr): g=1-a*smooth(s,rr); return lin2srgb(srgb2lin(img_srgb)/g[...,None])
lut=lut0.copy(); a=0.0; s=0.4
lam_s, lam_0 = 4.0, 0.02
for it in range(4):
    # 1) vignette dari LUT sekarang
    P=apply_lut(Of[tr],lut); best=None
    for s_ in np.arange(0.2,0.75,0.05):
        for a_ in np.arange(0,0.5,0.01):
            e=np.mean((apply_vig(P,a_,s_,rf[tr])-Ef[tr])**2)
            if best is None or e<best[0]: best=(e,a_,s_)
    _,a,s=best
    # 2) LUT dari target tanpa vignette
    T=unapply_vig(Ef[tr],a,s,rf[tr])
    M=(A.T@A + lam_s*(D.T@D) + lam_0*sp.identity(N**3)).tocsc()
    solve=spl.factorized(M)
    X=np.stack([solve(A.T@T[:,c]+lam_0*x0[:,c]) for c in range(3)],1)
    lut=np.clip(X,0,1).reshape(N,N,N,3)
    print('iter',it,'vignette a=%.2f s=%.2f'%(a,s))
def evaluate(lut_,a_,s_,sel):
    P=apply_vig(apply_lut(Of[sel],lut_),a_,s_,rf[sel]); return metrics(P,Ef[sel])
res={'identitas_holdout':metrics(Of[ho],Ef[ho]),
     'lut_diberikan_holdout':evaluate(lut0,0,0.5,ho),
     'lut_diberikan+vignette_holdout':None,
     'lut_baru+vignette_holdout':evaluate(lut,a,s,ho),
     'lut_baru_tanpa_vignette_holdout':evaluate(lut,0,0.5,ho)}
# vignette only on supplied lut (fit a,s)
P=apply_lut(Of[tr],lut0); best=None
for s_ in np.arange(0.2,0.75,0.05):
    for a_ in np.arange(0,0.5,0.01):
        e=np.mean((apply_vig(P,a_,s_,rf[tr])-Ef[tr])**2)
        if best is None or e<best[0]: best=(e,a_,s_)
res['lut_diberikan+vignette_holdout']=evaluate(lut0,best[1],best[2],ho)
for k,v in res.items(): print(k,v)
for ax in range(3): print('2nd diff max ax',ax,round(float(np.abs(np.diff(lut,2,axis=ax)).max()),4))
print('max change vs supplied',round(float(np.abs(lut-lut0).max()),4),'mean',round(float(np.abs(lut-lut0).mean()),5))
np.save('out/winter_lut.npy',lut); json.dump({'vignette_amount':float(a),'vignette_start':float(s),'metrics':res},open('out/winter_fit.json','w'),indent=1)
