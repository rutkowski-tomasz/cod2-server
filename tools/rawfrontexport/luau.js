// Values as Luau source: a list and a table of two fields or fewer on one line when what they hold is numbers, strings
// or lists of them; any other table a field a line.

// `value` as a Luau expression, its lines after the first indented by `depth` tabs.
export function luau(value, depth = 0) {
  if (typeof value === 'string') return JSON.stringify(value)
  if (typeof value !== 'object') return String(value)
  const isList = Array.isArray(value)
  if (!Object.keys(value).length) return '{}'
  const entries = isList ? value.map((item) => luau(item, depth + 1)) : Object.entries(value).map(([key, item]) => `${key} = ${luau(item, depth + 1)}`)
  const isFlat = (item) => typeof item !== 'object' || (Array.isArray(item) && item.every((x) => typeof x !== 'object'))
  const isShort = Object.values(value).every(isFlat) && (isList || entries.length <= 2)
  if (isShort) return `{ ${entries.join(', ')} }`
  const indent = '\t'.repeat(depth + 1)
  return `{\n${entries.map((entry) => `${indent}${entry},`).join('\n')}\n${'\t'.repeat(depth)}}`
}

// A module returning `value`, after `comment`'s lines.
export const luauModule = (comment, value) => `${comment.split('\n').map((line) => `-- ${line}`).join('\n')}\nreturn ${luau(value)}\n`
