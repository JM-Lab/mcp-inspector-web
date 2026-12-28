/*
 * All that the inspector keeps in the browser, and for how long: the table for storage.js. docs/storage.md says the same to a reader.
 * What it keeps in IndexedDB, the calls that were run, is in history.js, which joins the same storage.
 * The owner of a thing is its server's address: removing a server's card takes all of it.
 */
import { openStorage } from './storage.js'

export const KEPT = {
  /* The two lists, and the one list that 0.1.0 had. */
  servers: { key: 'v2', life: 'browser' },
  serversBefore: { key: 'v1', life: 'browser' },
  /* The servers that have not connected yet. */
  opened: { life: 'tab' },
  last: { life: 'both' },
  headers: { life: 'check' },
  /* Every header value, up to 0.1.4. */
  headersBefore: { key: 'header-tokens', life: 'tab' },
  inputs: { life: 'check', most: 50 },
  clientSecrets: { key: 'client-secrets', life: 'tab' },
  timeouts: { life: 'browser' },
  connectOnSelect: { key: 'connect-on-select', life: 'browser', text: true },
  badgeSize: { key: 'badge-size', life: 'browser', text: true },
  badgeCode: { key: 'badge-code', life: 'browser', text: true },
  /* The calls run with a value marked Secret. */
  calls: { life: 'tab' },
  /* What a link asked for, until its server connects. */
  handoff: { life: 'tab' },
  tool: { life: 'tab' },
  tokens: { life: 'tab', each: true },
  client: { life: 'browser', each: true },
  otherClients: { key: 'other-clients', life: 'browser', each: true },
  registeredSecrets: { key: 'registered-secrets', life: 'tab', each: true },
  clientIssuer: { key: 'client-issuer', life: 'browser', each: true },
  /* A sign-in under way, which may come back in another tab. state: written by 0.1.4 and before. */
  signIn: { key: 'oauth', life: 'browser' },
  verifier: { life: 'browser', each: true },
  discovery: { life: 'browser', each: true },
  state: { life: 'browser', each: true },
  trip: { life: 'browser', each: true },
}

export const openKept = ({ prefix, local, session }) => openStorage({ prefix, local, session, table: KEPT })
