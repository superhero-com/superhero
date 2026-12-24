import { areaFromFix, type Fix, fixLevel } from './area';
import { cutArea, type Level, type OwnArea } from './protocol';
import type { NearbyService, NearbySnapshot } from './service';

export interface RunnerDeps {
  service: Pick<NearbyService, 'sync' | 'reportArea' | 'snapshot'>;
  currentFix(level: Level): Promise<Fix | null>;
  canTakeFix?(): boolean;
  /**
   * Before the first visible tick syncs, and after every tick. `healthy` is
   * false when the relay failed the last time it was tried, which may be an
   * earlier tick. `foregroundArea` is our area from this session's last fix.
   * `fixChecked`: while sharing is on, whether this session finished looking
   * for that area. With it and no area, nobody can tell who is near (relay
   * down, no fix); without it, the check still runs.
   */
  onSnapshot(
    snapshot: NearbySnapshot,
    healthy: boolean,
    foregroundArea: OwnArea | null,
    fixChecked: boolean,
  ): void;
  onError?(error: unknown): void;
  now?: () => number;
}

/**
 * 'timer' is the interval while the page is visible; 'foreground' (the page
 * opened or came back) and 'manual' are worth an immediate fix. 'background'
 * runs while the tab is hidden and never takes one: the page shouldn't track
 * someone who isn't looking at it. Its matches use the area from the last fix.
 */
export type TickReason = 'foreground' | 'timer' | 'manual' | 'background';

/**
 * The tick interval. Each tick downloads every wrap of the last two hours
 * again, so this is what the page costs in data while open; a friend's card
 * or another device's settings show up within it.
 */
export const ACTIVE_TICK_MS = 5 * 60 * 1000;
/**
 * A timer tick takes no fix when one was taken this recently, e.g. on coming
 * to the foreground. Just under the tick, as a timer can fire a little early.
 */
export const FIX_EVERY_MS = ACTIVE_TICK_MS - 30 * 1000;
/**
 * While off, a device only checks whether another of ours turned it on: cheap
 * for the many people who never use the feature. Only a device that holds
 * settings checks at all, i.e. one whose screen was opened after some device of
 * the account saved them; any other connects to the relay only when asked.
 */
export const IDLE_SYNC_MS = 6 * 3600 * 1000;
/** After a failed idle sync, e.g. with the relay down, instead of every tick. */
export const IDLE_RETRY_MS = 15 * 60 * 1000;

/**
 * Decides what each tick does: sync the inbox, then take a fix and report the
 * area when sharing is on. An overlapping tick joins the one running, except a
 * manual one, which runs after it; manual ones asked for meanwhile share that
 * run. A tick never rejects; the next one retries.
 */
export class NearbyRunner {
  private running: { tick: Promise<void>; fixGeneration: number } | null = null;

  private manualNext: Promise<void> | null = null;

  private lastFixAt = -Infinity;

  private foregroundArea: OwnArea | null = null;

  private fixChecked = false;

  private fixGeneration = 0;

  private fixCutOff = false;

  /** Whether the stored state was shown since the start, or since `clearFix`. */
  private showedStored = false;

  private idleRetryAt = -Infinity;

  private relayHealthy = true;

  /** Whether the relay was tried in this tick, and failed. */
  private tried = false;

  private failed = false;

  private stopped = false;

  private readonly now: () => number;

  constructor(private readonly deps: RunnerDeps) {
    this.now = deps.now ?? Date.now;
  }

  /** For good, e.g. on an account switch: a tick still running ends at its next step, quietly. */
  stop(): void {
    this.stopped = true;
  }

  /** Whether a tick is running, which a new one other than manual would join. */
  get busy(): boolean {
    return this.running !== null;
  }

  /** False when the relay failed the last time a tick tried it. */
  get healthy(): boolean {
    return this.relayHealthy;
  }

  /** Whether the last visible tick had to look for our area, but the page was hidden by then. */
  get cutOff(): boolean {
    return this.fixCutOff;
  }

  /** Forgets our area, e.g. after a long time hidden: the next foreground tick finds it again. */
  clearFix(): void {
    this.fixGeneration += 1;
    this.lastFixAt = -Infinity;
    this.foregroundArea = null;
    this.fixChecked = false;
    this.showedStored = false;
  }

  tick(reason: TickReason): Promise<void> {
    if (this.stopped) return Promise.resolve();
    if (this.running) {
      const { tick, fixGeneration } = this.running;
      if (reason !== 'manual') {
        // A tick from before `clearFix` no longer gives an area; a manual one waiting does.
        const outdated = reason === 'foreground' && fixGeneration !== this.fixGeneration;
        return outdated ? this.manualNext ?? tick.then(() => this.tick(reason)) : tick;
      }
      // A manual tick follows a settings change the running one may have read too early.
      this.manualNext ??= tick.then(() => {
        this.manualNext = null;
        return this.tick('manual');
      });
      return this.manualNext;
    }
    const { fixGeneration } = this;
    const running = this.run(reason, fixGeneration)
      .catch((error: unknown) => {
        if (!this.stopped) this.deps.onError?.(error);
      })
      .finally(() => {
        this.running = null;
      });
    this.running = { tick: running, fixGeneration };
    return running;
  }

  private async run(reason: TickReason, fixGeneration: number): Promise<void> {
    const { service } = this.deps;
    this.tried = false;
    this.failed = false;
    const before = await service.snapshot();
    if (this.stopped) return;
    if (reason !== 'background' && !this.showedStored) {
      this.showedStored = true;
      this.show(before);
    }
    const nowMs = this.now();
    const idleDue = before.state.settings !== null
      && (before.syncedAt === null || nowMs - before.syncedAt * 1000 >= IDLE_SYNC_MS)
      && nowMs >= this.idleRetryAt;
    // A settings change the relay hasn't taken yet goes out with the sync, even while off.
    const pending = before.pending > 0;
    const enabled = !!before.state.settings?.enabled;
    let read = false;
    if (enabled || reason === 'manual' || idleDue || pending) {
      read = await this.attempt(() => service.sync({ manual: reason === 'manual' }));
      // Only the idle check backs off: sharing, or a change waiting to go out, keeps trying.
      if (!enabled && !pending && reason !== 'manual') {
        this.idleRetryAt = this.failed ? nowMs + IDLE_RETRY_MS : -Infinity;
      }
    }
    if (this.stopped) return;

    // Settings may have just arrived from another device. Only a tick that read them
    // shares: another device may have switched off, and a round from here would
    // overrule its 'off' cards with a newer seq.
    const synced = await service.snapshot();
    const sharing = !!synced.state.settings?.enabled;
    const visible = reason !== 'background';
    const canTakeFix = () => fixGeneration === this.fixGeneration && this.canTakeFix();
    const fixDue = visible && (reason !== 'timer' || nowMs - this.lastFixAt >= FIX_EVERY_MS);
    if (read && sharing && fixDue && canTakeFix()) {
      this.lastFixAt = nowMs;
      await this.attempt(async () => {
        // No finer than anyone needs: a change below that would only start rounds.
        const level = fixLevel(synced.state.settings);
        // Location off, no fix in time, or no borders to place it in (a chunk that failed to
        // load): nothing to report, and not the relay's fault.
        const fix = await this.deps.currentFix(level).catch(() => null);
        const area = fix && await areaFromFix(fix).catch(() => null);
        if (!canTakeFix()) return;
        const report = area && cutArea(area, level);
        this.foregroundArea = report && { area: report, at: Math.floor(this.now() / 1000) };
        if (report) await service.reportArea(report);
      });
    }
    if (this.stopped) return;
    if (visible) {
      this.fixCutOff = sharing && !canTakeFix();
      if (canTakeFix()) this.fixChecked = sharing;
    }
    // A tick that left the relay alone keeps the last verdict.
    if (this.tried) this.relayHealthy = !this.failed;
    const after = await service.snapshot();
    if (!this.stopped) this.show(after);
  }

  private show(snapshot: NearbySnapshot): void {
    this.deps.onSnapshot(snapshot, this.relayHealthy, this.foregroundArea, this.fixChecked);
  }

  private canTakeFix(): boolean {
    return !this.stopped && (this.deps.canTakeFix?.() ?? true);
  }

  /** Whether the task succeeded. */
  private async attempt(task: () => Promise<unknown>): Promise<boolean> {
    this.tried = true;
    try {
      await task();
      return true;
    } catch (error) {
      if (this.stopped) return false;
      this.failed = true;
      this.deps.onError?.(error);
      return false;
    }
  }
}
