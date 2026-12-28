/*
 * What the popups remember, Add to AI (add-to-ai.js) and the QR card (qr-card.js): the table for storage.js, as kept.js is for the
 * inspector. A page can use them without the inspector, so they are always under the same prefix.
 *   openPopupChoices(local) → { client, shell, cardWords, cardKind }     local: null keeps nothing after the page
 */
import { openStorage, storageOr } from './storage.js'

export const KEPT_BY_POPUPS = {
  client: { key: 'add-to-ai:last', life: 'browser', text: true },
  shell: { key: 'add-to-ai:shell', life: 'browser', text: true },
  cardWords: { key: 'qr-card:words', life: 'browser' },
  cardKind: { key: 'qr-card:kind', life: 'browser', text: true },
}

export const openPopupChoices = (local) => openStorage({ prefix: 'mcpi', local: local === null ? storageOr(() => null) : local, table: KEPT_BY_POPUPS }).kept
