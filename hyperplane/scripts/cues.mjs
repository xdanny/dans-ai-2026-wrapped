// Compare the visible prompt and the warmer button or glyph on each sampled
// frame. Build two used an orange glyph. Build three uses an orange button.
export function conflictingCues(samples) {
  return samples.filter(({ hint, colors, label }) => {
    if (!['left', 'right'].includes(hint)) return false
    const warmth = (c) => {
      const [r, g, b] = c.match(/\d+/g).map(Number)
      return r - b
    }
    const [left, right] = colors.map((c) => Math.max(warmth(c.text), warmth(c.background)))
    const wrong = hint === 'left' ? right > left : left > right
    return wrong || label.toLowerCase().includes(hint === 'left' ? 'right' : 'left')
  })
}
