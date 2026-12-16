// Some fresh games unlock a nearer flower on the second Split Blooms delivery.
// Record only the selected route. Goal coordinates always come from the frozen game.
const secondDelivery = (flight) =>
  Number.isInteger(flight.course) && flight.course >= 18 && flight.course < 24 && flight.branch === 1

export function captureRoute(aim, charged, landed) {
  const values = [aim.shortcut, charged.shortcut, landed.shortcut]
  if (values.every((value) => value === undefined)) return {}
  if (!values.every((value) => typeof value === 'boolean' && value === values[0]))
    throw Error('Route changed during a timed flight')
  if (values[0] && !secondDelivery(aim)) throw Error('Shortcut unavailable on this delivery')
  return { shortcut: values[0] }
}

export function replayRoute(leg, flight, previous) {
  if (flight.shortcut === undefined || flight.shortcut === false) return leg
  // The timed pilot always visits branch 0 first. Never infer a route from a
  // recorded time or try another goal if the recorded one fails verification.
  if (
    flight.shortcut !== true ||
    !secondDelivery(flight) ||
    previous?.branch !== 0 ||
    previous.course !== flight.course ||
    previous.hop !== flight.hop ||
    !leg.shortcut ||
    ![leg.shortcut.x, leg.shortcut.y, leg.shortcut.r].every(Number.isFinite) ||
    leg.shortcut.r <= 0
  )
    throw Error('Invalid or unavailable Split Blooms shortcut')
  return { ...leg, goal: leg.shortcut }
}
