/** Get entropy outside the render loop. Live workers share one session key,
 * while a new offline render gets a fresh one. Never store it in a patch. */
export function freshSeed(){
 if(globalThis.crypto?.getRandomValues)return globalThis.crypto.getRandomValues(new Uint32Array(1))[0]
 return Math.floor(Math.random()*4294967296)
}
export function mix32(x:number){
 x=Math.imul(x^(x>>>16),0x7feb352d)
 x=Math.imul(x^(x>>>15),0x846ca68b)
 return (x^(x>>>16))>>>0
}
/** Indexable sample and hold. Re-reading a cycle from a different port, or
 * looking back one step for a delayed partial, cannot advance another reader. */
export function noise(seed:number,index:number){
 return mix32(seed+Math.imul(index+1,0x9e3779b9))/2147483648-1
}
export function streamId(group:string,node:string){
 let h=2166136261
 const key=group+':'+node
 for(let i=0;i<key.length;i++)h=Math.imul(h^key.charCodeAt(i),16777619)
 return mix32(h)
}
