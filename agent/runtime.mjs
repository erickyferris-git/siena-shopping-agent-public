// Where runtime logs go (turns, events, widget, competitors).
// On Render this is a persistent disk (SIENA_RUNTIME_DIR=/var/data, see render.yaml), so logs survive deploys.
import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

export const RUNTIME = process.env.SIENA_RUNTIME_DIR || join(process.cwd(), 'brands', 'badbirdie', 'runtime');

// Conversation ref: a one-way hash of the session id. The widget writes it to the cart (siena_conv) so an order can be
// joined back to the chat without putting the session id, which unlocks the session, on the order.
export const convRef = (sessionId) => createHash('sha256').update(`conv:${sessionId}`).digest('hex').slice(0, 16);

export function appendLog(file, record) {
  mkdirSync(RUNTIME, { recursive: true });
  appendFileSync(join(RUNTIME, file), JSON.stringify(record) + '\n');
}
