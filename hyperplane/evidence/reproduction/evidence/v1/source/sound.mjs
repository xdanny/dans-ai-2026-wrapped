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
  launch:[220,440,660], assist:[523,784], brake:[494,392], needle:[784,988,1175],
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
