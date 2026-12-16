/*
 * An icon made from a name, for anything with no picture of its own (a client, a server card): its initials on a color
 * that comes from the name, so each one keeps the same color.
 */
export function initialsOf(label) {
  const words = String(label || '?')
    .replace(/\([^()]*\)/g, ' ')
    .split(/[\s-]+/)
    .filter(Boolean)
  return (words.length > 1 ? words[0][0] + words[1][0] : (words[0] || '?').slice(0, 2))
    .toUpperCase()
    .replace(/^(.)(.)$/, (_, first, second) => (words.length > 1 ? first + second : first + second.toLowerCase()))
}
export function hueOf(label) {
  let hue = 0
  for (const character of String(label)) hue = (hue * 31 + character.codePointAt(0)) % 360
  return hue
}
