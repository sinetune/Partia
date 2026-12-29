import {bands, type Bank, TAU, clamp} from './model'
/** Broadband residue is revoiced with independent noise bands, never a dry sample. */
export class NoiseBank{
 private gain=new Float64Array(bands.length)
 private z1=new Float64Array(bands.length)
 private z2=new Float64Array(bands.length)
 private seed=1
 clear(seed:number){
  this.gain.fill(0);this.z1.fill(0);this.z2.fill(0)
  this.seed=(seed*19724129+117)|0
 }
 add(bank:Bank,frame:number,level:number,transpose:number,sr:number,l:Float32Array,r:Float32Array,pan:number,count:number){
  const {gain,z1,z2}=this,fi=Math.floor(frame),ratio=frame-fi
  const pl=Math.cos((pan+1)*Math.PI/4),pr=Math.sin((pan+1)*Math.PI/4)
  const noise=bank.noise
  let seed=this.seed
  for(let j=0;j<bands.length;j++){
   const pos=fi*bank.bands+j
   const f=bands[j]*transpose
   const strength=(noise[pos]+(noise[pos+bank.bands]-noise[pos])*ratio)*level
   const end=f>=sr*.48?0:strength*clamp((sr*.48-f)/(sr*.06))
   let g=gain[j];gain[j]=end
   if(Math.abs(end)+Math.abs(g)<1e-8)continue
   const t=TAU*clamp(f,25,sr*.475)/sr,alpha=Math.sin(t)/2.65
   const b0=alpha/(1+alpha),a1=2*Math.cos(t)/(1+alpha),a2=(1-alpha)/(1+alpha)
   const step=(end-g)/count,normal=Math.sqrt(3/b0)
   let y1=z1[j],y2=z2[j]
   for(let s=0;s<count;s++){
    seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5
    const x=seed*(1/2147483648)*b0
    const y=x+y1
    y1=y2+a1*y;y2=-x-a2*y
    g+=step;l[s]+=pl*g*y*normal;r[s]+=pr*g*y*normal
   }
   z1[j]=y1;z2[j]=y2
  }
  this.seed=seed
 }
}
