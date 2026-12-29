declare module 'fourier-transform' {
 export function fft(data:Float64Array):[Float64Array,Float64Array]
 export function ifft(re:Float64Array,im:Float64Array,output?:Float64Array):Float64Array
}
declare const VOICE_JS:string, WORKLET_JS: string, WORKER_JS: string, MATRIX_B64: string, LICENSES_TEXT:string
declare const sampleRate: number
declare const PARTIA_PLUGIN:boolean
declare abstract class AudioWorkletProcessor {
  constructor(o?:any)
  port: MessagePort
}
declare function registerProcessor(n:string, d:typeof AudioWorkletProcessor): void
declare module '*.css'
