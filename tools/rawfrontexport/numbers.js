// Numbers as the map source and Raw Front's own files write them.
export const round = (value, per) => Math.round(value * per) / per || 0
export const toMillimetre = (metres) => round(metres, 1000)
export const toThousandth = (value) => round(value, 1000)

// A colour of 0 to 1 a channel as #rrggbb.
export const hexColour = (colour) => `#${colour.map((c) => Math.round(Math.min(1, Math.max(0, c)) * 255).toString(16).padStart(2, '0')).join('')}`
