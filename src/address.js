/*
 * Where an address points, by its host alone, with no lookup: this computer, or a private network.
 * In a module of its own so the trace (trace.js), which lib.js itself imports, can use it too.
 *   isLoopbackAddress(url)               on this computer alone
 *   isThisComputer(url)                  the same, by the names and addresses that can be nothing else
 *   isPrivateAddress(url)                on this computer or a private network
 *   isPrivateFromPublic(url, pageHref)   private, asked for from a page that is not (pageHref: this page's address by default)
 */

/* The host, lowercased, without IPv6 brackets or a trailing dot (localhost. is localhost); an IPv4 address inside IPv6 as that address. */
function hostName(url) {
  let host
  try {
    host = new URL(url).hostname
      .toLowerCase()
      .replace(/^\[|\]$/g, '')
      .replace(/\.$/, '')
  } catch (error) {
    return null
  }
  /*
   * ::ffff:127.0.0.1, which URL writes as ::ffff:7f00:1, and the older ::127.0.0.1 (::7f00:1). Also the two ways a network that has
   * IPv6 alone writes an IPv4 address: ::ffff:0:7f00:1 and 64:ff9b::7f00:1.
   */
  const mapped = /^(?:::(?:ffff:(?:0:)?)?|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(host)
  if (!mapped) return host
  const high = parseInt(mapped[1], 16),
    low = parseInt(mapped[2], 16)
  return [high >> 8, high & 255, low >> 8, low & 255].join('.')
}

const isLoopbackHost = (host) =>
  host === 'localhost' || host.endsWith('.localhost') || host === '0.0.0.0' || /^(127|0)\.\d+\.\d+\.\d+$/.test(host) || host === '::1' || host === '::'

/* An address on this computer alone (localhost, 127.x, 0.0.0.0, ::1): whoever else opens it reaches their own computer. */
export function isLoopbackAddress(url) {
  const host = hostName(url)
  return host !== null && isLoopbackHost(host)
}

/*
 * Stricter, for an address a person is asked to open with no encryption: localhost, *.localhost, 127.x and ::1 as the browser reads them.
 * 0.0.0.0 and :: are any address of the computer, and an IPv4 address inside IPv6 is one more way to write it that nobody needs here.
 */
export function isThisComputer(url) {
  try {
    const host = new URL(url).hostname
    return host === 'localhost' || host.endsWith('.localhost') || /^127\.\d+\.\d+\.\d+$/.test(host) || host === '[::1]'
  } catch (error) {
    return false
  }
}

/*
 * An address on this computer or a private network (localhost, 127.x, 10.x, 172.16-31.x, 192.168.x, 169.254.x, 100.64-127.x, 192.0.0.x,
 * 198.18-19.x, .local, .lan and the other endings nobody can register, a name with no dot, IPv6 loopback and local ranges).
 * A link from someone else must not make the browser call such an address by itself.
 */
export function isPrivateAddress(url) {
  const host = hostName(url)
  if (host === null) return false
  if (isLoopbackHost(host)) return true
  if (/\.(local|internal|lan|home\.arpa|localdomain|home|corp|intranet|private)$/.test(host)) return true
  /* A name with no dot (intranet, nas) is looked up on the network the computer is on. */
  if (/^[a-z0-9-]+$/.test(host) && !/^\d+$/.test(host)) return true
  if (/^10\.\d+\.\d+\.\d+$/.test(host) || /^192\.168\.\d+\.\d+$/.test(host) || /^169\.254\.\d+\.\d+$/.test(host)) return true
  /* Kept for protocols and for measuring networks (192.0.0.0/24, 198.18.0.0/15): no server of the internet is there. */
  if (/^192\.0\.0\.\d+$/.test(host) || /^198\.1[89]\.\d+\.\d+$/.test(host)) return true
  const range172 = /^172\.(\d+)\.\d+\.\d+$/.exec(host)
  if (range172 && +range172[1] >= 16 && +range172[1] <= 31) return true
  /* Shared address space (100.64.0.0/10), as a VPN or a carrier hands out. */
  const range100 = /^100\.(\d+)\.\d+\.\d+$/.exec(host)
  if (range100 && +range100[1] >= 64 && +range100[1] <= 127) return true
  /* Unique local (fc00::/7) and link-local (fe80::/10). */
  return /^f[cd][0-9a-f]{2}:/.test(host) || /^fe[89ab][0-9a-f]:/.test(host)
}

/* A page on the internet asking for a private address: the browser asks first (Local Network Access), and may refuse. */
export function isPrivateFromPublic(url, pageHref = typeof location !== 'undefined' ? location.href : null) {
  return !!pageHref && isPrivateAddress(url) && !isPrivateAddress(pageHref)
}
