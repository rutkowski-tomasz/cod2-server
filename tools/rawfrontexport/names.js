// `name` in lowercase letters, digits and _, as Raw Front names a file it finds by name.
export const assetName = (name) => name.toLowerCase().replace(/[^a-z0-9_]/g, '_')

// `assetName(name)`, or it with _2, _3… when `taken` holds it; added to `taken`.
export function uniqueName(name, taken) {
  const clean = assetName(name)
  let unique = clean
  for (let n = 2; taken.has(unique); n++) unique = `${clean}_${n}`
  taken.add(unique)
  return unique
}
