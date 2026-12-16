const notes = {
  harvest:[784,988,1319,1568], faded:[370,294], rush:[294],
  start:[330,494,660], charge:[247], full:[660,988], launch:[392,784],
  assist:[523,784], pollen:[880,1319], rebound:[196,330], brake:[440,330],
  weave:[659,784,988,1319], bloom:[392,494,587,784,988,1175],
  miss:[294,196], lock:[784], tick:[330], jet:[220], drag:[262,220]
}
let ctx, bus, wind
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
function sweep(){
  if(!wind){
    wind=ctx.createBuffer(1,Math.floor(ctx.sampleRate*.52),ctx.sampleRate)
    const samples=wind.getChannelData(0)
    for(let i=0;i<samples.length;i++) samples[i]=Math.random()*2-1
  }
  const source=ctx.createBufferSource(),filter=ctx.createBiquadFilter(),gain=ctx.createGain()
  source.buffer=wind
  const t=ctx.currentTime
  filter.type='bandpass'
  filter.frequency.setValueAtTime(420,t)
  filter.frequency.exponentialRampToValueAtTime(3200,t+.21)
  filter.frequency.exponentialRampToValueAtTime(240,t+.51)
  gain.gain.setValueAtTime(0,t)
  gain.gain.linearRampToValueAtTime(1.6,t+.18)
  gain.gain.exponentialRampToValueAtTime(.001,t+.51)
  source.connect(filter).connect(gain).connect(bus)
  source.start(t)
}
export function play(name) {
  if (!bus?.gain.value) return
  if(name==='rush') sweep()
  notes[name]?.forEach((hz,i)=>{
    const start = ctx.currentTime + i*.078
    const osc = ctx.createOscillator(), gain = ctx.createGain()
    osc.frequency.value = hz
    if(name==='rush'||name==='assist'||name==='brake'){
      osc.type='triangle'
      osc.frequency.exponentialRampToValueAtTime(hz*(name==='brake' ? .45 : 2.4),start+.21)
    }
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
