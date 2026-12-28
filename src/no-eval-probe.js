/*
 * The MCP SDK checks its messages with zod, and zod finds out whether it may compile its checks by trying `new Function('')` once. A
 * page whose Content-Security-Policy has no 'unsafe-eval' stops that try and reports it as a violation, though nothing breaks. Told not
 * to compile (jitless), zod does not try, and checks the plain way: a few messages at a time here, so nobody waits for it.
 * Imported before the SDK, which makes its schemas as it loads. A page that set jitless itself, to true or false, keeps its choice.
 */
import { config } from 'zod/v4/core'

if (config().jitless === undefined) config({ jitless: true })
