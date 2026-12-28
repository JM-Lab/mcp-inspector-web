/*
 * Where the person was: the server open last, its tab and the item in it.
 *   lastPlace(slot) → { read, keep, forget }     slot: KEPT.last of kept.js, which a tab has of its own and a new one from the last
 *     read()           { server, tab?, item? }, or null when there is none. server is '' once the person emptied the lists
 *     keep(place)
 *     forget(server)   when it is of that server
 */
export const lastPlace = (slot) => ({
  read() {
    const { server, tab, item } = slot.get() || {}
    if (typeof server !== 'string') return null
    return { server, ...(typeof tab === 'string' ? { tab } : {}), ...(typeof item === 'string' ? { item } : {}) }
  },
  keep: (place) => slot.set(place),
  forget: (server) => slot.change((place) => (!place || place.server === server ? { server: '' } : place)),
})
