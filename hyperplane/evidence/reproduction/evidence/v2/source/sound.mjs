let context
export function enable(on) {
  if (!window.AudioContext) return
  if (on) {
    context ??= new AudioContext()
    context.resume()
  } else context?.suspend()
}
const notes = {
  start:[330,494], aim:[660], lock:[659,988], charge:[294], full:[880],
  launch:[220,440,660], assist:[392,587,784,1175], harvest:[784,988,1319,1568], fizzle:[330,247], brake:[494,392], needle:[784,988,1175],
  pollen:[988,1319], rebound:[262,392], drag:[330], miss:[294,220],
  bloom:[392,494,587,784,988,1175]
}
export function play(name) {
  if (!context || context.state!=='running') return
  notes[name]?.forEach((frequency,i)=>{
    const t=context.currentTime+i*(name==='bloom'?.095:.052)
    const osc=context.createOscillator(), gain=context.createGain()
    osc.frequency.value=frequency
    gain.gain.setValueAtTime(0,t)
    gain.gain.linearRampToValueAtTime(name==='aim'?.016:.065,t+.009)
    gain.gain.exponentialRampToValueAtTime(.0001,t+(name==='bloom'?.85:.32))
    osc.connect(gain).connect(context.destination)
    osc.start(t)
    osc.stop(t+.9)
  })
}

// A filtered rush crests at closest approach.
export function rush(){
  if(!context||context.state!=='running')return
  const t=context.currentTime,noise=context.createBuffer(1,context.sampleRate,context.sampleRate)
  const samples=noise.getChannelData(0)
  for(let i=0;i<samples.length;i++)samples[i]=2*Math.random()-1
  const source=context.createBufferSource(),filter=context.createBiquadFilter(),gain=context.createGain()
  source.buffer=noise
  filter.type='bandpass'
  filter.frequency.setValueAtTime(240,t)
  filter.frequency.exponentialRampToValueAtTime(2400,t+.52)
  filter.frequency.exponentialRampToValueAtTime(360,t+1)
  gain.gain.setValueAtTime(0,t)
  gain.gain.linearRampToValueAtTime(.22,t+.52)
  gain.gain.linearRampToValueAtTime(0,t+1)
  source.connect(filter).connect(gain).connect(context.destination)
  source.start(t)
}
