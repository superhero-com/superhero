import React, {
  useCallback, useEffect, useRef, useState,
} from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import '@/features/manifesto/ink.css';
import './WalletSignPrompt.css';
import { cn } from '@/lib/utils';
import {
  CircleAlert, Fingerprint, Loader2, Lock, LifeBuoy, ShieldCheck, Zap,
} from 'lucide-react';
import {
  NO_PROMPT_MOUNTED, UNLOCK_CANCELLED, subscribeUnlockRequests, type UnlockRequest,
} from '../unlock-broker';
import {
  hasFactor, passkeyUnlockProvider, passphraseUnlockProvider, recoveryUnlockProvider,
} from '../wallet-lifecycle';
import { QUICK_MINUTES } from '../quick-budget';
import { RECOVERY_CODE_DIGITS, recoveryCodeDigits } from '../recovery';
import { summarizeTransaction, type TxSummary } from '../tx-summary';
import type { SigningContext, UnlockProvider } from '../inline-signer';

/**
 * Is this grant an actual signature? Only the payload kinds are; `chat-session`
 * and `nostr-link` were given a context precisely because they are NOT, so every
 * control that says "sign" must ask this rather than test for a context at all.
 * A type predicate, so the WYSIWYS block narrows to the kinds that have a payload.
 */
const isSignatureContext = (
  c?: SigningContext,
): c is Extract<SigningContext, { payload: string }> => (
  c?.kind === 'transaction' || c?.kind === 'message' || c?.kind === 'scheduled-post'
);

/**
 * P4 integration — the in-page unlock + WYSIWYS confirmation surface.
 *
 * This component IS the security-relevant half of the `UnlockProvider` contract
 * (`inline-signer.ts`): the signer will not produce a signature until this
 * prompt returns a KEK, and this prompt does not return one until the user has
 * (a) seen a decoded description of the exact payload and (b) passed
 * user-verification — the device passkey ceremony, or re-entering the
 * passphrase. On eligible actions the user can separately authorize a limited
 * session. Consent is opt-in and scoped to this request, never the next one.
 *
 * Honest limit, stated where the code lives: under same-origin
 * custody this dialog is only as trustworthy as the origin is free of injected
 * script. Script running on `superhero.com` controls the whole DOM and could
 * forge this surface. That is the accepted residual of the same-origin decision,
 * and the reason the P0 origin hardening — not this component — is the actual
 * boundary.
 *
 * Mounted only when the inline wallet is enabled (see `AeSdkProvider`), and
 * lazily imported so its dependencies never enter the main chunk.
 */

// Matches WalletOnboarding's design-system anchoring: AeCard `glass` tokens,
// shadcn Input tokens, 44px minimum tap targets.
const card = 'sh-ink wallet-review-card relative overflow-hidden w-full max-w-md mx-auto rounded-2xl border bg-glass-bg '
  + 'border-glass-border shadow-glass backdrop-blur-card p-6';
const primaryBtn = 'wallet-review-primary w-full min-h-[44px] py-3 rounded-lg font-bold '
  + 'text-sm disabled:opacity-40 disabled:cursor-not-allowed transition-all hover:shadow-lg hover:shadow-blue-500/25 '
  + 'inline-flex items-center justify-center gap-2';
const ghostBtn = 'w-full min-h-[44px] py-3 rounded-xl bg-white/[0.05] border border-white/[0.1] text-white/80 text-sm '
  + 'hover:bg-white/[0.08] disabled:opacity-40 disabled:cursor-not-allowed transition-colors '
  + 'inline-flex items-center justify-center gap-2';
const input = 'wallet-review-input w-full min-h-[44px] rounded-lg border border-input bg-white/[0.04] px-3 py-3 text-sm text-white '
  + 'shadow-sm transition-colors placeholder:text-muted-foreground focus-visible:outline-none '
  + 'focus-visible:ring-1 focus-visible:ring-ring';

/** Which unlock the user is currently typing into (the passkey needs no field). */
type Mode = 'passphrase' | 'recovery';

/**
 * Renders one decoded transaction (or, recursively, the inner transaction a
 * `PayingForTx` pays for). It renders only what `summarizeTransaction` could
 * decode; the fail-closed decision — whether the user is allowed to approve at
 * all — is made by the prompt, not here.
 */
const SummaryBlock = ({ summary, nested = false, sponsored = false }: {
  summary: TxSummary; nested?: boolean; sponsored?: boolean;
}) => (
  <div className={nested ? 'mt-2 rounded-lg border border-white/10 bg-white/[0.03] p-2.5' : ''}>
    <p className="text-sm font-medium mb-1">{summary.title}</p>
    {summary.effect && <p className="text-xs text-white/70 mb-2">{summary.effect}</p>}
    {summary.caution && (
      <div className="mb-2 flex items-start gap-2 rounded-lg border border-amber-400/30 bg-amber-400/10 px-2.5 py-2 text-xs text-amber-300">
        <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />
        <span>{summary.caution}</span>
      </div>
    )}
    <dl className="space-y-1.5">
      {summary.rows.map((row) => (
        <div key={row.label} className="flex items-start justify-between gap-3">
          <dt className="text-xs text-muted-foreground shrink-0">
            {sponsored && ['Network fee', 'Gas, at most'].includes(row.label) ? `${row.label} (sponsor pays)` : row.label}
          </dt>
          <dd className={cn(
            'text-xs font-mono break-all text-right',
            row.emphasis ? 'text-white' : 'text-white/70',
          )}
          >
            {row.value}
          </dd>
        </div>
      ))}
    </dl>
    {summary.inner && (
      <div className="mt-2">
        <p className="text-[11px] uppercase tracking-wide text-muted-foreground mb-1">
          Transaction being paid for
        </p>
        <SummaryBlock summary={summary.inner} nested />
      </div>
    )}
  </div>
);

const WalletSignPrompt = () => {
  const [queue, setQueue] = useState<UnlockRequest[]>([]);
  const [mode, setMode] = useState<Mode>('passphrase');
  const [secret, setSecret] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const active = queue[0];
  const [approvedId, setApprovedId] = useState<number | null>(null);
  const quickLimit = active?.context?.kind === 'transaction' && !active.context.innerTx
    ? active.context.quickLimit : undefined;
  const startQuick = Boolean(quickLimit && approvedId === active?.id);

  // Mirror of `queue` readable from the unmount cleanup. A state updater is not
  // an option there: React discards updates queued on an unmounted component, so
  // rejecting from inside `setQueue` would silently never run and leave the
  // signature hanging forever — the exact opposite of failing closed.
  const queueRef = useRef<UnlockRequest[]>([]);
  useEffect(() => { queueRef.current = queue; }, [queue]);

  const dequeue = useCallback((request: UnlockRequest) => {
    setQueue((prev) => prev.filter((queued) => queued !== request));
  }, []);

  useEffect(() => subscribeUnlockRequests((request) => {
    setQueue((prev) => [...prev, request]);
    // The broker has already rejected a withdrawn request; this only takes it off screen.
    request.signal?.addEventListener('abort', () => dequeue(request), { once: true });
  }), [dequeue]);

  // Fail closed on unmount: anything still pending is rejected rather than left
  // hanging, so the SDK surfaces an error instead of wedging mid-signature.
  useEffect(() => () => {
    queueRef.current.forEach((r) => r.reject(new Error(NO_PROMPT_MOUNTED)));
    queueRef.current = [];
  }, []);

  // Reset per-request UI state whenever a new request reaches the head of the
  // queue, so a typed passphrase can never leak across two confirmations.
  useEffect(() => {
    setSecret('');
    setError('');
    setBusy(false);
    setMode(active && hasFactor(active.record, 'passphrase') ? 'passphrase' : 'recovery');
  }, [active]);

  // Takes a factory, not a provider: `recoveryUnlockProvider` parses the code as
  // it is constructed, and a throw there would escape this try and leave the user
  // with a dead button and no message.
  const runUnlock = useCallback(async (makeProvider: () => UnlockProvider) => {
    const request = active;
    if (!request) return;
    setError('');
    setBusy(true);
    try {
      const result = await makeProvider()(request.record, request.context);
      // A withdrawn request is settled already, and the form on screen belongs to the next one.
      if (request.signal?.aborted) return;
      request.resolve(startQuick ? { ...result, startQuick: true } : result);
      setSecret('');
      dequeue(request);
    } catch (e) {
      // Stay on the prompt so the user can retry a mistyped passphrase or a
      // dismissed biometric prompt; the request is NOT settled here. A withdrawn
      // request is off screen already, and its error must not land on the next one.
      if (!request.signal?.aborted) setError((e as Error).message || 'Could not verify — try again.');
    } finally {
      if (!request.signal?.aborted) setBusy(false);
    }
  }, [active, dequeue, startQuick]);

  const cancel = useCallback(() => {
    if (!active) return;
    active.reject(new Error(UNLOCK_CANCELLED));
    setSecret('');
    dequeue(active);
  }, [active, dequeue]);

  if (!active) return null;

  const { context, record } = active;
  const canPasskey = hasFactor(record, 'webauthn-prf');
  const canPassphrase = hasFactor(record, 'passphrase');
  const canRecovery = hasFactor(record, 'recovery-code');
  const hasTransaction = context?.kind === 'transaction'
    || (context?.kind === 'scheduled-post' && context.payload !== '');
  const summary = hasTransaction ? summarizeTransaction(context.payload) : null;

  // Fail closed: a transaction we could not decode cannot be explained, so it
  // cannot be approved here. No user-verification controls are offered — only
  // Cancel — so there is no "show raw bytes and click anyway" path.
  const blockApproval = hasTransaction && !summary;

  let heading = 'Confirm it’s you';
  if (context?.kind === 'transaction') heading = 'Confirm this transaction';
  else if (context?.kind === 'scheduled-post') heading = hasTransaction ? 'Sign and pay for this post' : 'Sign this post';
  else if (context?.kind === 'message') heading = 'Sign this message';
  else if (context?.kind === 'chat-session') heading = 'Unlock chat';
  else if (context?.kind === 'nostr-link') heading = 'Link your chat identity';

  // What the approval actually grants. The default is a one-shot signature; the
  // chat kinds are NOT, and saying so is the whole point of naming them.
  let grantDescription = 'You’re approving this one signature only.';
  if (quickLimit) {
    grantDescription = 'Check the details, then sign once or start quick approvals.';
  } else if (context?.kind === 'scheduled-post') {
    grantDescription = hasTransaction
      ? 'You’re approving two things: this post, which Superhero publishes for you, and the payment for it.'
      : 'You’re approving this post, which Superhero publishes for you. It replaces the one you signed before.';
  } else if (context?.kind === 'chat-session') {
    grantDescription = 'This unlocks your chat identity, which stays available while you are '
      + `using chat and locks itself after ${context.idleMinutes} minutes idle. `
      + 'Your wallet is not unlocked for anything else.';
  } else if (context?.kind === 'nostr-link') {
    grantDescription = 'This derives the chat identity that signs your one-time link proof. '
      + 'It is held for the rest of this flow, then dropped.';
  }

  // A partial recovery code can only fail, so it never becomes submittable.
  const typedDigits = recoveryCodeDigits(secret);
  const secretReady = mode === 'recovery'
    ? typedDigits === RECOVERY_CODE_DIGITS
    : secret.length > 0;
  const codeHint = typedDigits > RECOVERY_CODE_DIGITS
    ? `${typedDigits} characters — a recovery code is ${RECOVERY_CODE_DIGITS}`
    : `${typedDigits} of ${RECOVERY_CODE_DIGITS} characters`;

  // Must track `grantDescription`: a button promising a signature over a grant
  // that is a rolling chat session is the one place the user reads before acting.
  let submitLabel = 'Unlock';
  if (startQuick) submitLabel = 'Sign & start quick approvals';
  else if (isSignatureContext(context)) submitLabel = 'Approve & sign';
  else if (context?.kind === 'chat-session') submitLabel = 'Approve & unlock';
  else if (context?.kind === 'nostr-link') submitLabel = 'Approve & link';

  const submitSecret = () => runUnlock(
    () => (mode === 'recovery' ? recoveryUnlockProvider(secret) : passphraseUnlockProvider(secret)),
  );

  return (
    // A Radix `Dialog`, not a bare `createPortal`, because a signature is
    // routinely requested FROM a modal — the Send sheet (ModalProvider) stays
    // open across it to show the receipt. Radix modals do four things to
    // everything outside their own content: `pointer-events: none` on <body>,
    // a trapped focus scope, `aria-hidden` on siblings, and a scroll lock. A
    // prompt portalled to <body> as a mere sibling is subject to all four, and
    // renders on top while being completely dead to taps, typing and
    // scrolling. Raising z-index does not help — the problem is layer identity,
    // not paint order. Joining the same layer stack as the topmost member is
    // what makes this the surface that owns the pointer, the focus and the
    // scroll for as long as a signature is pending.
    <Dialog.Root
      open
      modal
      onOpenChange={(next) => { if (!next) cancel(); }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[2100] bg-[#0a0a0f]/95" />
        <Dialog.Content
          // Above every other surface, because a signature can be requested from
          // any of them: app chrome is z-[1100], the onboarding overlay z-[1200],
          // and ModalProvider's dialogs z-[2001]/z-[2002].
          className="wallet-review fixed inset-0 z-[2100] text-white overflow-y-auto touch-manipulation outline-none"
          style={{
            paddingTop: 'env(safe-area-inset-top, 0px)',
            paddingBottom: 'env(safe-area-inset-bottom, 0px)',
            WebkitTapHighlightColor: 'transparent',
            overscrollBehavior: 'contain',
          }}
          // Escape is the only dismissal, and it means Cancel — which rejects
          // the signature. Mid-verification it is ignored rather than tearing
          // down a ceremony that is already in flight.
          onEscapeKeyDown={(e) => { if (busy) e.preventDefault(); }}
          // There is no "outside": this covers the viewport. Anything Radix
          // would read as an outside interaction is a stray event from the
          // sheet underneath, and must never cancel a signature.
          onInteractOutside={(e) => e.preventDefault()}
          // Let the sheet's own (now resumed) focus scope decide where focus
          // lands once the prompt goes away.
          onCloseAutoFocus={(e) => e.preventDefault()}
        >
          <div className="min-h-full flex flex-col items-center justify-center px-3 py-5">
            <div key={active.id} className="w-full max-w-md mx-auto animate-in fade-in-0 slide-in-from-bottom-3 duration-200 ease-out">
              <div className={card}>
                <header className="wallet-review-head">
                  <ShieldCheck aria-hidden="true" />
                  <Dialog.Title className="ink-title">{heading}</Dialog.Title>
                </header>
                <Dialog.Description className="text-sm text-[#d7cee8] mb-4">
                  {grantDescription}
                </Dialog.Description>

                {/* ---------- WYSIWYS: exactly what is about to be signed ---------- */}
                {isSignatureContext(context) && (
                  <div className="mb-4 rounded-xl border border-white/10 bg-white/[0.03] p-3">
                    {context.kind === 'scheduled-post' && (
                      <div className="mb-3 border-b border-white/10 pb-3">
                        <p className="text-sm font-medium mb-1">
                          <bdi dir="ltr">
                            {`Post on ${new Date(context.post.publishAt).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short' })}`}
                          </bdi>
                        </p>
                        {context.post.content && (
                          <p className="text-sm break-words whitespace-pre-wrap text-white" dir="auto">{context.post.content}</p>
                        )}
                        {context.post.media.map((reference) => (
                          <p key={reference} className="mt-1 text-[10px] font-mono break-all text-white/70">{`Image ${reference}`}</p>
                        ))}
                      </div>
                    )}
                    {summary && <SummaryBlock summary={summary} sponsored={context.kind === 'transaction' && context.innerTx === true} />}
                    {summary && context.kind === 'transaction' && context.innerTx === true && (
                      <p className="mt-2 text-xs text-white/70">
                        This signature requires a fee sponsor. Your wallet still pays any AE sent
                        with the call.
                      </p>
                    )}
                    {blockApproval && (
                      <div className="flex items-start gap-2 text-xs text-amber-300">
                        <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />
                        <span>
                          This transaction could not be decoded, so its contents can&apos;t be
                          shown — and it can&apos;t be approved here. Cancel it, and only retry
                          from a source you trust.
                        </span>
                      </div>
                    )}
                    {context.kind === 'message' && (
                      <>
                        <p className="text-sm font-medium mb-2">Message</p>
                        <p className="text-xs font-mono break-all whitespace-pre-wrap text-white">{context.payload}</p>
                      </>
                    )}
                    {context.networkId && (
                      <p className="mt-2 pt-2 border-t border-white/10 text-[11px] text-muted-foreground">
                        Network:
                        {' '}
                        {context.networkId}
                      </p>
                    )}
                    {/* The exact bytes, always available — the summary is a convenience,
                        this is the ground truth the signature covers. */}
                    {hasTransaction && (
                      <details className="mt-2">
                        <summary className="cursor-pointer text-[11px] text-muted-foreground hover:text-white/80">
                          Show raw transaction
                        </summary>
                        <p className="mt-1 text-[10px] font-mono break-all text-white/50">{context.payload}</p>
                      </details>
                    )}
                  </div>
                )}

                {quickLimit && !blockApproval && (
                  <label htmlFor="wallet-quick-approve" className="mb-4 flex items-start gap-3 rounded-lg border border-cyan-300/40 bg-cyan-300/5 p-3 cursor-pointer">
                    <input
                      id="wallet-quick-approve"
                      type="checkbox"
                      className="wallet-review-check"
                      checked={startQuick}
                      disabled={busy}
                      onChange={(event) => setApprovedId(event.target.checked ? active.id : null)}
                    />
                    <span className="min-w-0 text-xs leading-relaxed text-white/80">
                      <span className="mb-1 flex items-center gap-1 font-bold text-sm text-cyan-200">
                        <Zap className="h-4 w-4 shrink-0" aria-hidden />
                        {`Quick approvals for ${QUICK_MINUTES} min`}
                      </span>
                      {'Anyone using this tab can like, unlike, post, reply, tip or send AE without another prompt. '}
                      {`Each action must cost less than ${quickLimit} AE. `}
                      {'The same cap covers the session, including this action, fees and maximum gas. '}
                      Stop anytime in Settings.
                    </span>
                  </label>
                )}

                {/* ---------- User verification ---------- */}
                {/* Suppressed entirely when approval is blocked (undecodable tx): the
                    only action then is Cancel. */}
                {/* Labels are wrapped for the reason translationSafeChildren
                    gives; these buttons are raw, so they do not get it free. */}
                {!blockApproval && canPasskey && (
                  <button type="button" className={`${primaryBtn} mb-3`} disabled={busy} onClick={() => runUnlock(() => passkeyUnlockProvider())}>
                    {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Fingerprint className="h-4 w-4" />}
                    <span>{startQuick ? 'Sign & start quick approvals with this device' : 'Unlock with this device'}</span>
                  </button>
                )}

                {!blockApproval && (canPassphrase || canRecovery) && (
                  <>
                    <label className="block text-xs text-muted-foreground mb-1" htmlFor="wallet-unlock-secret">
                      {mode === 'recovery' ? 'Recovery code' : 'Passphrase'}
                    </label>
                    <input
                      id="wallet-unlock-secret"
                      className={`${input} mb-2 ${mode === 'recovery' ? 'font-mono' : ''}`}
                      type={mode === 'recovery' ? 'text' : 'password'}
                      value={secret}
                      disabled={busy}
                      autoComplete={mode === 'recovery' ? 'off' : 'current-password'}
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      placeholder={mode === 'recovery' ? 'XXXX-XXXX-…' : 'passphrase'}
                      aria-describedby={mode === 'recovery' ? 'wallet-unlock-code-progress' : undefined}
                      onChange={(e) => setSecret(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter' && secretReady && !busy) submitSecret(); }}
                    />
                    {/* Says what the button below is waiting for — a half-typed code
                        otherwise leaves it greyed out with no reason given. */}
                    {mode === 'recovery' && (
                      <p
                        id="wallet-unlock-code-progress"
                        className={cn('mb-2 text-[11px]', secretReady ? 'text-emerald-300' : 'text-muted-foreground')}
                      >
                        {secretReady ? 'Code complete.' : codeHint}
                      </p>
                    )}
                    <button type="button" className={`${canPasskey ? ghostBtn : primaryBtn} mb-2`} disabled={busy || !secretReady} onClick={submitSecret}>
                      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Lock className="h-4 w-4" />}
                      <span>{submitLabel}</span>
                    </button>
                  </>
                )}

                {!blockApproval && canRecovery && canPassphrase && (
                  <button
                    type="button"
                    className="mb-2 inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 text-xs text-muted-foreground hover:text-white/80 transition-colors"
                    onClick={() => { setMode(mode === 'recovery' ? 'passphrase' : 'recovery'); setSecret(''); setError(''); }}
                  >
                    <LifeBuoy className="h-3.5 w-3.5" />
                    <span>{mode === 'recovery' ? 'Use my passphrase instead' : 'Use my recovery code instead'}</span>
                  </button>
                )}

                {error && (
                  <div className="mb-3 flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                    <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{error}</span>
                  </div>
                )}

                <button type="button" className={ghostBtn} disabled={busy} onClick={cancel}>Cancel</button>

                {queue.length > 1 && (
                  <p className="mt-3 text-center text-[11px] text-muted-foreground">
                    {`${queue.length - 1} more request${queue.length > 2 ? 's' : ''} waiting`}
                  </p>
                )}
              </div>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
};

export default WalletSignPrompt;
