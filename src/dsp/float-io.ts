// Portable Float32 payloads for the patch and native host. Supported
// platforms use little-endian IEEE 754 samples.
export function encodeFloats(a:Float32Array){
 const u=new Uint8Array(a.buffer,a.byteOffset,a.byteLength)
 let str=''
 for(let i=0;i<u.length;i+=16384)str+=String.fromCharCode(...u.subarray(i,i+16384))
 return btoa(str)
}
export function floats(s:string){
 const v=atob(s)
 if(v.length%4)throw Error('浮点采样长度错误')
 const buf=new Uint8Array(v.length)
 for(let i=0;i<buf.length;i++)buf[i]=v.charCodeAt(i)
 return new Float32Array(buf.buffer)
}
