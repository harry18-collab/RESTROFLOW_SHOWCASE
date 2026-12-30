/**
 * In-process order change notifications for the live order stream.
 *
 * When the same server process creates or updates an order and serves an
 * open stream, the stream is woken immediately (no waiting for the next
 * database check). With several server instances (e.g. serverless), each
 * stream still picks changes up through its short database check interval.
 */

import { EventEmitter } from 'node:events';

export interface OrderChangedEvent {
  restaurantId: string;
  branchId: string;
  orderId: string;
}

const emitter = new EventEmitter();
// One listener per open stream; many staff tabs can be open at once.
emitter.setMaxListeners(0);

const EVENT = 'order-changed';

export function emitOrderChanged(event: OrderChangedEvent): void {
  emitter.emit(EVENT, event);
}

export function onOrderChanged(listener: (event: OrderChangedEvent) => void): () => void {
  emitter.on(EVENT, listener);
  return () => emitter.off(EVENT, listener);
}
