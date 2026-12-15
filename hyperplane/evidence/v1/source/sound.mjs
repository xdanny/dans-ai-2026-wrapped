const notes = {
  start:[330,494,660], charge:[247], full:[660,988], launch:[392,784],
  assist:[523,784], pollen:[880,1319], rebound:[196,330], brake:[440,330],
  weave:[659,784,988,1319], bloom:[392,494,587,784,988,1175],
  miss:[294,196], lock:[784], tick:[330], jet:[220], drag:[262,220]
}
let ctx, bus
export function enable(on) {
  if (!ctx && on && window.AudioContext) {
    ctx = new AudioContext()
    bus = ctx.createGain()
    bus.connect(ctx.destination)
  }
  if (!ctx) return
  bus.gain.value = on ? .075 : 0
  if (on && ctx.state === 'suspended') ctx.resume().catch(()=>{})
}
export function play(name) {
  if (!bus?.gain.value) return
  notes[name]?.forEach((hz,i)=>{
    const start = ctx.currentTime + i*.078
    const osc = ctx.createOscillator(), gain = ctx.createGain()
    osc.frequency.value = hz
    if (name==='launch') osc.frequency.exponentialRampToValueAtTime(hz*2,start+.18)
    const end = start+(name==='tick' ? .045 : .38)
    gain.gain.setValueAtTime(0,start)
    gain.gain.linearRampToValueAtTime(name==='tick' ? .25 : 1,start+.009)
    gain.gain.exponentialRampToValueAtTime(.001,end)
    osc.connect(gain).connect(bus)
    osc.start(start)
    osc.stop(end)
  })
}
