/*
 * Writing a header's value into its example ("Bearer <token>"), with no UI: the fields for it are in app.js and dom.js (secretField).
 */
/* The registry writes what goes in a header as a template, "Bearer {key}" or "Bearer ${KEY}": here its variable is the blank to fill, "Bearer <key>". */
export const withBlanks = (template) => String(template || '').replace(/\$?\{([^{}]+)\}/g, '<$1>')

/* What a header's value looks like: a hint from the registry is for the header it names. */
export const headerExample = (name, hint) => withBlanks(hint) || (name.trim().toLowerCase() === 'authorization' ? 'Bearer <token>' : '<token>')

/*
 * The part of an example to write over, as "<token>" in "Bearer <token>": { start, end }, or null when there is nothing
 * around it worth keeping, or no such part.
 */
export function blankOf(example) {
  const blank = /<[^<>]+>/.exec(example)
  return blank && blank[0] !== example ? { start: blank.index, end: blank.index + blank[0].length } : null
}

/* What was written into an example: nothing while it is as it was, or has only the words around its blank. */
export function withoutExample(value, example) {
  const written = value.trim()
  const blank = blankOf(example)
  const around = blank && (example.slice(0, blank.start) + example.slice(blank.end)).trim()
  return written === example || (blank && written === around) ? '' : written
}

/* A whole value pasted over the blank ("Bearer abc" into "Bearer <token>") has the words before it once. */
export function withoutRepeat(value, example) {
  const blank = blankOf(example)
  const before = blank ? example.slice(0, blank.start) : ''
  const rest = value.slice(before.length)
  const repeats = before && value.startsWith(before) && rest.toLowerCase().startsWith(before.toLowerCase())
  return repeats ? before + rest.slice(before.length) : value
}
