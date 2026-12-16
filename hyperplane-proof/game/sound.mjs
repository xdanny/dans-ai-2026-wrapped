let context
export function wake() {
  if (!window.AudioContext) return
  context ??= new AudioContext()
  if (context.state === 'suspended') context.resume()
}

const phrases = {
  tap:[440], lock:[660,880], charge:[330,415,494], full:[988],
  launch:[392,587,784], jet:[524], bounce:[220], pollen:[880,1320],
  ring:[784], harvest:[988,1318,1568,1976], assist:[494,988], second:[659,1318], miss:[294,196], bloom:[523,659,784,1047],
  weave:[659,988,1318,1568]
}
export function play(name) {
  if (!context) return
  if(["enter","assist","second"].includes(name)){
    const t=context.currentTime, tone=context.createOscillator(), gain=context.createGain()
    tone.type="triangle"
    tone.frequency.setValueAtTime(82,t)
    tone.frequency.exponentialRampToValueAtTime(name==="enter"?220:520,t+.44)
    gain.gain.setValueAtTime(0,t)
    gain.gain.linearRampToValueAtTime(.085,t+.19)
    gain.gain.exponentialRampToValueAtTime(.0001,t+.58)
    tone.connect(gain).connect(context.destination)
    tone.start(t)
    tone.stop(t+.6)
  }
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
