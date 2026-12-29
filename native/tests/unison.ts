import {preset} from '../../src/dsp/presets'
import {addUnit,connectGrid} from '../../src/dsp/grid'
import {compareChord} from './chord'
const p=preset(13),g=p.groups[0],grid=g.grid!
p.level=-20
grid.nodes.find(n=>n.kind==='osc')!.unison={mode:'blurred',seed:65535,count:4,detune:13,width:.75,phase:.65,
 voices:[{gain:-3.5},{cents:7.5,pan:.38,phase:-80}]}
for(const [mode,trim] of [['random',-8],['uniform',-6],['hz',-5]] as const){
 const kind=mode==='random'?'osc':'tone'
 const n=addUnit(g,kind,150,400)
 n.trim=trim
 n.unison={count:3,mode,detune:18,hz:3.7,width:.6,phase:.4,seed:703,voices:[{hz:-8.25,pan:-1}]}
 if(kind==='osc')connectGrid(grid,'source',n.id,'partial')
 connectGrid(grid,'env',n.id,'amp')
 connectGrid(grid,n.id,'out','audio')
 if(mode==='uniform')connectGrid(grid,n.id,'osc','pm').depth=.22
}
compareChord(p,'unison')
