/* The address with no slash at its end. Read from the end: a pattern such as /\/+$/ takes seconds on a long run of slashes before another sign. */
export function withoutEndSlashes(address) {
  let end = address.length
  while (end > 0 && address[end - 1] === '/') end--
  return address.slice(0, end)
}
