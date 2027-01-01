/*
 * Words that change their language where they stand: what is typed, open, running or answered on the page stays as it is.
 * Words that are to change are given as a function, () => ui.close, that is asked again at each rewrite. Given as text they stay.
 *   wordsOf(words)              the text they are now
 *   live(node, slot, write)     write() now, and at each rewrite. slot names what it writes on the node: a later one takes its place, and
 *                               null in place of write leaves what is there as it is
 *   say(element, words, name)   puts words in an element, or in its attribute of that name
 *   liveText(words)             a text node with words to change
 *   rewrite(root)               writes the words anew in root and all that is in it
 */
const writers = new WeakMap()

export const wordsOf = (words) => (typeof words === 'function' ? words() : words)

export function live(node, slot, write) {
  const slots = writers.get(node) || new Map()
  if (write) writers.set(node, slots.set(slot, write))
  else slots.delete(slot)
  if (write) write()
}

export function liveText(words) {
  const node = document.createTextNode('')
  live(node, 'text', () => (node.data = words()))
  return node
}

export function say(element, words, name) {
  const isLive = typeof words === 'function'
  if (!name) {
    if (isLive) element.replaceChildren(liveText(words))
    else element.textContent = words
    return
  }
  const write = () => element.setAttribute(name, wordsOf(words))
  live(element, name, isLive ? write : null)
  if (!isLive) write()
}

export function rewrite(root) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT)
  /* All of them first: some writers put other nodes in the place of theirs. */
  const nodes = [root]
  while (walker.nextNode()) nodes.push(walker.currentNode)
  for (const node of nodes) for (const write of [...(writers.get(node) || new Map()).values()]) write()
}
