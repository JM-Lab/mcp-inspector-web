/*
 * The styles a part brings with it (the debugger, the Add to AI popup, the QR card), put where the part is shown: the document, or the
 * shadow tree it is in. They go in as a stylesheet that tree adopts. A Content-Security-Policy with no 'unsafe-inline' for styles lets
 * that through and stops a <style> element, which is what a browser with no such stylesheets gets (Safari before 16.4).
 *   ownStyle(name, css, near)   near: an element of the tree the part is shown in. With none, or one that is in no tree yet, the document.
 */
const sheets = new Map()

function made(css) {
  try {
    const sheet = new CSSStyleSheet()
    sheet.replaceSync(css)
    return sheet
  } catch (_) {
    return null
  }
}
function sheetOf(name, css) {
  if (!sheets.has(name)) sheets.set(name, made(css))
  return sheets.get(name)
}

/* A stylesheet made in this document is adopted by it and by its shadow trees alone: another document's tree gets the element. */
function adopt(tree, sheet) {
  try {
    if (!tree.adoptedStyleSheets.includes(sheet)) tree.adoptedStyleSheets = [...tree.adoptedStyleSheets, sheet]
    return true
  } catch (_) {
    return false
  }
}

export function ownStyle(name, css, near) {
  if (typeof document === 'undefined') return
  const tree = near && near.isConnected ? near.getRootNode() : document
  const sheet = 'adoptedStyleSheets' in tree ? sheetOf(name, css) : null
  if (sheet && adopt(tree, sheet)) return
  const holder = tree.head || tree
  if ([...holder.children].some((child) => child.dataset && child.dataset.mcpiStyle === name)) return
  const style = (tree.ownerDocument || tree).createElement('style')
  style.dataset.mcpiStyle = name
  style.textContent = css
  holder.append(style)
}
