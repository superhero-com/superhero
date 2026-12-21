import { decode } from '@aeternity/aepp-sdk';
import { CONFIG } from '@/config';

export type TipReceipt = {
  txHash: string; account: string; recipient: string;
  amount: string; payload: string; network: string;
};

async function nodeRead(path: string) {
  const response = await fetch(`${CONFIG.NODE_URL.replace(/\/$/, '')}/v3/${path}?int-as-string=true`, {
    cache: 'no-store', signal: AbortSignal.timeout(10000),
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('Tip confirmation is temporarily unavailable');
  return response.json();
}

/** A plain spend succeeds when mined. GA execution must additionally be successful. */
export async function tipExecution(receipt: TipReceipt): Promise<'sent' | 'confirmed' | 'failed'> {
  if (receipt.network !== CONFIG.NETWORK) throw new Error('Switch back to the tip network to check it');
  const status = await nodeRead('status');
  if (status?.network_id !== receipt.network) throw new Error('Tip node network mismatch');
  const record = await nodeRead(`transactions/${encodeURIComponent(receipt.txHash)}`);
  if (!record || Number(record.block_height) <= 0) return 'sent';
  if (!record.block_hash || record.block_hash === 'none') return 'sent';
  let { tx } = record;
  if (tx?.type === 'GAMetaTx' || tx?.type === 'GaMetaTx') {
    const info = await nodeRead(`transactions/${encodeURIComponent(receipt.txHash)}/info`);
    const result = info?.ga_info?.return_type;
    if (result === 'revert' || result === 'error') return 'failed';
    if (result !== 'ok') return 'sent';
    tx = tx.tx?.tx ?? tx.tx;
  }
  if (tx?.type !== 'SpendTx') return 'failed';
  let payload: string;
  try { payload = new TextDecoder().decode(decode(tx.payload)); } catch { return 'failed'; }
  if (tx.sender_id !== receipt.account || tx.recipient_id !== receipt.recipient
    || String(tx.amount) !== receipt.amount || payload !== receipt.payload) return 'failed';
  // Recheck inclusion after reading execution data; a reorg is a pending state.
  const current = await nodeRead(`transactions/${encodeURIComponent(receipt.txHash)}`);
  return current?.block_hash === record.block_hash && Number(current.block_height) > 0 ? 'confirmed' : 'sent';
}

export async function waitForTip(receipt: TipReceipt, attempt = 0): Promise<void> {
  const state = await tipExecution(receipt).catch(() => 'sent');
  if (state === 'failed') throw new Error('The tip transaction failed');
  if (state === 'confirmed') return undefined;
  if (attempt >= 89) throw new Error('The tip is still awaiting confirmation. Check its transaction before sending again.');
  await new Promise((resolve) => { setTimeout(resolve, 2000); });
  return waitForTip(receipt, attempt + 1);
}
