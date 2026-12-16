let context
export function wake() {
  if (!window.AudioContext) return
  context ??= new AudioContext()
  if (context.state === 'suspended') context.resume()
}

const phrases = {
  tap:[440], lock:[660,880], charge:[330,415,494], full:[988],
  launch:[392,587,784], jet:[524], bounce:[220], pollen:[880,1320],
  assist:[659], second:[988], miss:[294,196], bloom:[523,659,784,1047],
  weave:[659,988,1318,1568]
}
export function play(name) {
  if (!context) return
  phrases[name]?.forEach((frequency,i)=>{
    const tone=context.createOscillator(), gain=context.createGain()
    const t=context.currentTime+i*(name==='charge' ? .15 : name==='weave' ? .025 : .075)
    const duration=name==='tap' ? .08 : .54
    tone.frequency.value=frequency
    gain.gain.setValueAtTime(0,t)
    gain.gain.linearRampToValueAtTime(.055,t+.009)
    gain.gain.exponentialRampToValueAtTime(.0001,t+duration)
    tone.connect(gain).connect(context.destination)
    tone.start(t)
    tone.stop(t+duration)
  })
}
