import {preset} from '../src/dsp/presets'
import {unit,connectGrid,type Port} from '../src/dsp/grid'
import {defaultWave} from '../src/dsp/wave-read'
import {assetFromFrames,waveFrames} from '../src/dsp/wave-build'

export function cycleSaw(){
 const p=preset(13)
 p.name='Cycle Saw'
 p.groups[0].grid!.nodes.find(n=>n.kind==='osc')!.cycle=true
 return p
}

// The same patch is used by the browser, the real host and the listening example.
export function waveMotion(){
 const p=preset(13),g=p.groups[0]
 p.name='Amber Motion';p.level=-8;g.name='波表流动'
 const grid=g.grid={nodes:[unit('tone',330,0,'main'),unit('env',0,0,'env'),unit('lfo',0,220,'lfo'),
  unit('tone',0,465,'mod'),unit('out',650,45,'out')],links:[]}
 const [carrier,,,mod]=grid.nodes
 carrier.wave={...defaultWave,source:'custom',asset:assetFromFrames('Four Shapes',waveFrames({source:'basic'})),
  position:.51,spectral:'disperse',depth:.24,warp:'bend',amount:.12}
 carrier.unison={count:3,width:.79,detune:9,phase:.36,mode:'uniform'}
 mod.value=12;mod.trim=-11
 mod.wave={...defaultWave,source:'triangle',warp:'fold',amount:.18}
 g.env={a:.035,d:.8,s:.64,r:.33}
 g.lfo={...g.lfo,active:true,rate:.34}
 const link=(from:string,port:Port,depth:number)=>{connectGrid(grid,from,'main',port).depth=depth}
 link('env','amp',1);link('env','warp',.48);link('lfo','spectrum',.22);link('lfo','frame',.48)
 link('mod','pm',.45)
 connectGrid(grid,'main','out','audio')
 return p
}
