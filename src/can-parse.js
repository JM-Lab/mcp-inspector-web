/* URL.canParse, which Safari has since 17, Chrome since 120 and Firefox since 115. The MCP SDK in the bundle calls this one too (scripts/bundle-options.js). */
export function canParse(address, base) {
  try {
    return Boolean(new URL(address, base))
  } catch {
    return false
  }
}
