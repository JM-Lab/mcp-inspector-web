/*
 * Each item's pane, kept on this visit while another is shown (app.js): going back finds what was typed, a call still running,
 * and the answer and screen as they were. A reload starts empty.
 *   keptPanes() → { find, keep, prune, dropServer }
 *     find(where, item, conn, linked)   the view kept for the item, or null when it is drawn anew: its definition changed, it is
 *                                       on another connection, or values come to fill in, of a tool link or handed by the
 *                                       page that hosts the inspector (linked)
 *     keep(where, item, conn, view)     keeps view, and returns the one it replaces, if any
 *     prune(server, tab, names)         lets go of the items of that tab the server no longer lists, and returns their views
 *     dropServer(server)                lets go of all of a server's items, and returns their views
 *   where is { server, tab, name }. A view is what panes.js returns ({ pane, refresh? }); this module never looks inside it.
 */
export function keptPanes() {
  const kept = new Map()
  const slotOf = ({ server, tab, name }) => JSON.stringify([server, tab, name])
  const letGo = (keep) => {
    const gone = []
    for (const [slot, entry] of kept) {
      const [server, tab, name] = JSON.parse(slot)
      if (keep(server, tab, name)) continue
      kept.delete(slot)
      gone.push(entry.view)
    }
    return gone
  }
  return {
    find(where, item, conn, linked) {
      const entry = kept.get(slotOf(where))
      if (!entry || linked || entry.item !== JSON.stringify(item) || entry.conn !== conn) return null
      return entry.view
    },
    keep(where, item, conn, view) {
      const slot = slotOf(where)
      const before = kept.get(slot)
      kept.set(slot, { item: JSON.stringify(item), conn, view })
      return before && before.view !== view ? before.view : null
    },
    prune(server, tab, names) {
      const listed = new Set(names)
      return letGo((keptServer, keptTab, name) => keptServer !== server || keptTab !== tab || listed.has(name))
    },
    dropServer(server) {
      return letGo((keptServer) => keptServer !== server)
    },
  }
}
