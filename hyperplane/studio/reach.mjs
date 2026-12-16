export const GOAL = 20_000_000
export const MONTHS = 12
export const rate = (value) => Number.isFinite(value) && value >= 0 && value <= 1
const parameters = ['exposure', 'click', 'launch', 'newShare']

export function project(population, scenario, months = MONTHS) {
  if (
    !Number.isSafeInteger(population) ||
    population < 1 ||
    !Number.isInteger(months) ||
    months < 1 ||
    !parameters.every((k) => rate(scenario?.[k]))
  )
    throw Error('Invalid reach assumption')
  const { exposure, click, launch, newShare } = scenario
  const monthly = population * exposure * click * launch
  const factor = 1 + (months - 1) * newShare
  const unique = monthly * factor
  const requiredExposure = click * launch > 0 ? GOAL / (population * click * launch * factor) : null
  return { monthly: Math.round(monthly), unique: Math.round(unique), requiredExposure }
}

export function sensitivities(population, scenario) {
  return parameters.map((name) => ({
    name,
    ...project(population, { ...scenario, [name]: scenario[name] * 0.8 })
  }))
}
