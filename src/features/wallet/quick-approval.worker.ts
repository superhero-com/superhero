import type { QuickRequest, QuickResponse } from './quick-budget';
import { openQuickSession } from './quick-session';

// One worker per explicit approval. No extension, re-keying or arbitrary
// signing RPC. A new grant requires a new worker and fresh verification.
let sign: Awaited<ReturnType<typeof openQuickSession>>['sign'] | undefined;
let opened = false;

async function handle(request: QuickRequest): Promise<QuickResponse> {
  if (request.kind === 'open' && !opened) {
    opened = true;
    const { grant, first } = request;
    const result = await openQuickSession(grant, first);
    sign = result.sign;
    setTimeout(() => globalThis.close(), grant.expiresAt - Date.now());
    return { kind: 'ready', remaining: result.remaining };
  }
  if (request.kind === 'sign' && sign) return sign(request.action);
  return { kind: 'closed' };
}

globalThis.onmessage = async ({ data, ports }: MessageEvent<QuickRequest>) => {
  const [port] = ports;
  try {
    const response = await handle(data);
    port.postMessage(response);
    if (response.kind === 'closed') globalThis.close();
  } catch {
    // Never forward exceptions, transaction data or key material.
    port.postMessage({ kind: 'closed' });
    globalThis.close();
  } finally {
    port.close();
  }
};
