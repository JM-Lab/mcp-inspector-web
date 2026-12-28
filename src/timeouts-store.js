/*
 * The time limits (timeouts.js) of the servers a site lists itself (options.servers), as the person using this browser changed them. A
 * server the person added or viewed keeps its limits with itself (lib.js saveStore). The site's list is made anew with each page, so what
 * was changed for one of its servers is kept here, by the server's key and address, and put on it again.
 *   pinnedTimeouts(slot) → { put, keep, usual }
 *     put(server) → server   with the limits kept for it in place of the site's, if there are any. Once for each, as the list is made
 *     keep(server)           keeps the limits the server has now, or nothing where they are the site's own
 *     usual(server)          what the site gave it: what "Back to defaults" goes back to. null for none, and for any other server
 * slot, KEPT.timeouts of kept.js, holds a list of [key and address, limits], the 40 last kept, the oldest first.
 */
import { changedLimits, cleanTimeouts } from './timeouts.js'
import { serverUrl } from './lib.js'

const MOST_KEPT = 40

const idOf = ({ key, url }) => key + ' ' + (serverUrl(url) || url)

export function pinnedTimeouts(slot) {
  const given = new WeakMap()
  const read = () => {
    const entries = slot.get()
    return Array.isArray(entries) ? entries.filter((entry) => Array.isArray(entry) && entry[1] && typeof entry[1] === 'object') : []
  }
  const usual = (server) => cleanTimeouts(given.get(server))
  return {
    put(server) {
      given.set(server, server.timeouts)
      const kept = read().find((entry) => entry[0] === idOf(server))
      if (kept) server.timeouts = cleanTimeouts(kept[1])
      return server
    },
    keep(server) {
      const entries = read().filter((entry) => entry[0] !== idOf(server))
      if (changedLimits(server.timeouts, usual(server)).length) entries.push([idOf(server), cleanTimeouts(server.timeouts) || {}])
      slot.set(entries.length ? entries.slice(-MOST_KEPT) : null)
    },
    usual,
  }
}
