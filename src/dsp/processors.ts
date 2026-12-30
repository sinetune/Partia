import {clamp,MAX_HARMONICS,TAU} from './model'
import {majorPentatonic,type Chord} from './chord'

/** Parameters stored with the graph node. Delay lines, integrators and clocks are voice-local. */
export type Phaser={
 kind:'phaser';scale:'harmonic'|'hz'|'octave'
 harmonic:number;hz:number;octave:number
 width:number;offset:number;speed:number;wet:number;paused:boolean;reverse:boolean
}
export type Filter={kind:'svf';mode:'low'|'band'|'high'|'notch';cutoff:number;q:number;wet:number}
export type Equalizer={kind:'eq';mode:'bell'|'lowShelf'|'highShelf';cutoff:number;q:number;boost:number}
export type Chorus={kind:'chorus';rate:number;depth:number;spread:number;wet:number}
export type Delay={kind:'delay';time:number;feedback:number;damping:number;pingPong:boolean;wet:number}
export type Processor=Phaser|Chord|Filter|Equalizer|Chorus|Delay
export type Effect=Exclude<Processor,Phaser|Chord>
export const processorNames={
 chord:'和弦化',phaser:'分音 Phaser',svf:'多模式滤波',eq:'参数均衡',chorus:'立体声合唱',delay:'立体声延迟'
} satisfies Record<Processor['kind'],string>
export const isProcessor=(k:string):k is Processor['kind']=>Object.hasOwn(processorNames,k)
export const defaults={
 chord:{kind:'chord',mode:'stack',intervals:[0,4,7],tonic:0,scale:majorPentatonic,wet:1},
 phaser:{kind:'phaser',scale:'harmonic',harmonic:6,hz:660,octave:1,width:.6,offset:.5,speed:.32,wet:1,paused:false,reverse:false},
 svf:{kind:'svf',mode:'low',cutoff:1200,q:.71,wet:1},
 eq:{kind:'eq',mode:'bell',cutoff:900,q:1,boost:4},
 chorus:{kind:'chorus',rate:.45,depth:3,spread:.5,wet:.38},
 delay:{kind:'delay',time:250,feedback:.38,damping:8000,pingPong:true,wet:.3}
} satisfies {[K in Processor['kind']]:Extract<Processor,{kind:K}>}

// Width describes the full span of a raised-cosine notch, in cycles.
export function maskGain(cycles:number,width:number,wet:number){
 const d=Math.abs(cycles-Math.round(cycles))
 return d>=width*.5?1:1-wet*(.5+.5*Math.cos(TAU*d/width))
}
export function phaserGain(scale:Phaser['scale'],id:number,freq:number,spacing:number,phase:number,width:number,wet:number){
 // A free partial has no harmonic number. Never map F1 to an artificial H513.
 if(scale==='harmonic'?id>MAX_HARMONICS:!(freq>0))return 1
 const x=scale==='harmonic'?id-1:scale==='hz'?freq:Math.log2(freq/440)
 return maskGain(x/spacing-phase,width,wet)
}
export function phaseAfter(phase:number,speed:number,seconds:number){
 const x=phase+clamp(speed,-20,20)*seconds
 return x-Math.floor(x)
}
