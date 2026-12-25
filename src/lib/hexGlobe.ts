/**
 * One globe on the page (handoff v7, engine.js: the page part of HexGlobe): turning by drag with a short run-out, arrow
 * keys, picking a place, the animation loop, stopping off screen, and changes from one forecast step to the next.
 * The steps come from the shared worker (globeData.ts); the drawing from globeRenderer.ts.
 * When the browser takes the graphics context away, the drawing is built again on its return, with the same step, view
 * and switches; if it does not return within a few seconds, onFail is called.
 */
import { GlobeRenderer } from './globeRenderer';
import { joinGlobe } from './globeData';
import { pack, paint } from './globeTextures';
import { N6 } from './globeGrid';
import { countsRealFrames, FrameGovernor } from './globeGovernor';
import type { GlobeShared } from '../types/GlobeShared';
import type { GlobeStepReply } from '../types/GlobeStepReply';
import type { GlobeView } from '../types/GlobeView';
import type { SeaField } from '../types/SeaField';
import type { SeaState } from '../types/SeaState';
import type { GlobeOptions } from '../types/GlobeOptions';
import type { GlobeReading } from '../types/GlobeReading';
import type { GlobeStats } from '../types/GlobeStats';



/** Eight directions, north first; `from` indexes it. */
export const DIRECTIONS = 8;


export class HexGlobe {
  readonly view: GlobeView;
  private o: GlobeOptions;
  private r: GlobeRenderer;
  private link: ReturnType<typeof joinGlobe>;
  private cur: SeaState | null = null;
  private drawn: SeaField | null = null;
  private pB: Float32Array | null = null;
  private mix = 1;
  private time = 0;
  private vx = 0;
  private drag: { x: number; y: number; lo: number; la: number; m: number; t: number; px: number; v?: number } | null = null;
  private raf = 0;
  private t0 = 0;
  private dead = false;
  private seen = true;
  private io: IntersectionObserver | null = null;
  private ro: ResizeObserver | null = null;
  private first = true;
  private dirty = false;
  private gov: FrameGovernor;
  private list: Uint32Array | null = null;
  private lists: Float32Array | null = null;
  private lost = false;
  private lostTimer = 0;
  readonly still: boolean;
  /** Step shown now (the last one the worker answered), and the step asked for last. */
  stepNo: number;
  private want: number;
  readonly stats: GlobeStats;
  onReady: (() => void) | null = null;
  onPick: ((p: GlobeReading | null) => void) | null = null;
  onStep: (() => void) | null = null;
  /** A step could not be loaded; the globe still shows the one before. */
  onStepFailed: ((step: number) => void) | null = null;
  onSeen: ((seen: boolean) => void) | null = null;
  /** The device is too slow even after drawing less: the page switches Time and Motion off. */
  onTooSlow: (() => void) | null = null;
  /** The drawing cannot go on (the graphics context did not come back). */
  onFail: (() => void) | null = null;
  /** Milliseconds to wait for a lost graphics context to come back. */
  static RESTORE_MS = 3000;

  private constructor(
    private cv: HTMLCanvasElement,
    private shared: GlobeShared,
    r: GlobeRenderer,
    o: GlobeOptions,
  ) {
    this.o = o;
    this.view = { ...o.view };
    this.r = r;
    this.stepNo = this.want = o.step;
    this.still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const phone = matchMedia('(pointer: coarse)').matches;
    this.gov = new FrameGovernor(Math.min(phone ? 1.5 : 2, devicePixelRatio || 1), -0.5);
    this.stats = { drawMs: [], frameGaps: [], stepMs: [], ratio: this.gov.ratio, cull: this.gov.cull, cells: 0, workerBytes: 0, mostAbove: 0, crowd: 0 };
    this.link = joinGlobe(
      (rep) => this.apply(rep),
      (step) => this.onStepFailed?.(step),
    );
    this.events();
    this.io = new IntersectionObserver((e) => {
      this.seen = e[e.length - 1]!.isIntersecting;
      this.onSeen?.(this.seen);
      this.wake();
    });
    this.io.observe(cv);
    this.ro = new ResizeObserver(() => this.wake(true));
    this.ro.observe(cv);
    document.addEventListener('visibilitychange', this.onVisible);
    cv.addEventListener('webglcontextlost', this.onLost);
    cv.addEventListener('webglcontextrestored', this.onRestored);
    this.ask(o.step, true);
  }

  /** A globe on this canvas, or null when the browser has no WebGL2. */
  static create(cv: HTMLCanvasElement, shared: GlobeShared, o: GlobeOptions): HexGlobe | null {
    const r = GlobeRenderer.create(cv, shared);
    return r ? new HexGlobe(cv, shared, r, o) : null;
  }

  /** Go to a forecast step; the change fades in unless motion is reduced. */
  to(step: number): void {
    this.want = step;
    this.ask(step);
  }

  /** Asks the worker for a step, with the switches the surface lists depend on. */
  private ask(step: number, now = false): void {
    this.link.ask({ step, mode: this.o.mode, now, rock: this.o.rock > 0 });
  }

  /** Change how the globe draws: cell mode, look, motion or rocking. */
  set(o: Partial<Pick<GlobeOptions, 'mode' | 'look' | 'move' | 'rock'>>): void {
    // The cells, the look and the boats change the surface lists, so they go through the worker.
    const ask = o.mode !== undefined || o.look !== undefined || o.rock !== undefined;
    Object.assign(this.o, o);
    if (o.look) this.o.look = { ...this.o.look, ...o.look };
    if (ask) this.ask(this.want);
    this.wake(true);
  }

  get seenNow(): boolean {
    return this.seen;
  }

  /** True while the loop runs (for the tests: it must stop off screen). */
  get running(): boolean {
    return this.raf !== 0;
  }

  private apply(rep: GlobeStepReply): void {
    if (this.dead) return;
    const st: SeaState = { H: rep.H, T: rep.T, D: rep.D, F: rep.F, none: rep.none, sizeBy: rep.sizeBy };
    this.stats.stepMs.push(rep.ms);
    this.stats.workerBytes = rep.workerBytes;
    if (this.pB && !this.first) {
      this.r.send('a', this.pB);
      this.mix = 0;
    }
    this.cur = st;
    this.drawn = rep.drawn;
    this.pB = pack(rep.drawn, this.shared.land, this.o.look, rep.none);
    this.r.send('b', this.pB);
    if (this.first) {
      this.r.send('a', this.pB);
      this.mix = 1;
    }
    if (this.still) this.mix = 1;
    const [C, D] = paint(st, this.shared.land, this.o.look);
    this.r.send('tint', C);
    this.r.send('dirs', D);
    this.r.setList(rep.list);
    this.r.setHang(rep.lists);
    this.list = rep.list;
    this.lists = rep.lists;
    this.stats.mostAbove = Math.max(this.stats.mostAbove, rep.most);
    this.stats.crowd += rep.crowd;
    this.stepNo = rep.step;
    const wasFirst = this.first;
    this.first = false;
    this.wake(true);
    if (wasFirst) this.onReady?.();
    this.onStep?.();
  }

  private busy(): boolean {
    return this.mix < 1 || !!this.drag || Math.abs(this.vx) > 0.01 || (!this.still && this.o.move);
  }

  /** Starts the loop if anything moves; `once` draws at least one frame. */
  wake(once = false): void {
    if (this.raf || this.dead || this.first || this.lost) return;
    // Off screen nothing is calculated or drawn; a change waits until the globe is seen again.
    if (!this.seen) {
      if (once) this.dirty = true;
      return;
    }
    once ||= this.dirty;
    this.dirty = false;
    if (!once && !this.busy()) return;
    this.t0 = 0;
    this.gov.away();
    const f = (t: number) => {
      this.raf = 0;
      const gap = this.t0 ? t - this.t0 : 16;
      const dt = Math.min(0.05, gap / 1000);
      this.t0 = t;
      if (!this.still) this.time += dt * 1.5;
      if (this.mix < 1) this.mix = Math.min(1, this.mix + dt / this.o.fade);
      if (!this.drag) {
        this.view.lon += this.vx * dt;
        this.vx *= Math.exp(-dt * 2.2);
      }
      this.frame();
      if (countsRealFrames()) this.adapt(gap);
      else push(this.stats.frameGaps, gap);
      if (!this.dead && !this.lost && this.seen && this.busy()) this.raf = requestAnimationFrame(f);
    };
    this.raf = requestAnimationFrame(f);
  }

  /** Draws one frame now. */
  frame(mixOverride?: number): void {
    if (this.lost) return;
    const t0 = performance.now();
    const e = mixOverride ?? this.mix;
    const ok = this.r.draw({
      view: this.view,
      mix: this.o.even ? e : e * e * (3 - 2 * e),
      time: this.time,
      motion: this.o.move,
      rock: this.o.rock,
      ratio: this.stats.ratio,
      cull: this.stats.cull,
    });
    if (!ok) return;
    this.stats.cells = this.r.count;
    push(this.stats.drawMs, performance.now() - t0);
  }

  /** For the hole test: hold the change at a moment and draw it. */
  hold(mix: number, time: number): void {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.mix = mix;
    this.time = time;
    this.o.move = false;
    this.frame(mix);
  }

  /** One frame's gap to the governor (FrameGovernor), which may ask to draw less or to stop moving. */
  adapt(gap: number): void {
    push(this.stats.frameGaps, gap);
    if (this.drag || document.hidden) return;
    const act = this.gov.frame(gap);
    this.stats.ratio = this.gov.ratio;
    this.stats.cull = this.gov.cull;
    if (act === 'stop-moving') {
      this.o.move = false;
      this.onTooSlow?.();
    }
  }

  private onVisible = () => {
    if (document.hidden) this.gov.away();
  };

  private onLost = (e: Event) => {
    // Ask the browser to give the context back; draw nothing until then.
    e.preventDefault();
    this.lost = true;
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    clearTimeout(this.lostTimer);
    this.lostTimer = window.setTimeout(() => {
      if (this.lost && !this.dead) this.onFail?.();
    }, HexGlobe.RESTORE_MS);
  };

  private onRestored = () => {
    clearTimeout(this.lostTimer);
    const r = GlobeRenderer.create(this.cv, this.shared);
    if (!r) {
      this.onFail?.();
      return;
    }
    this.r = r;
    this.lost = false;
    // The same step, view and switches as before: the step now shown, without a change.
    if (this.cur && this.drawn && this.list) {
      this.pB = pack(this.drawn, this.shared.land, this.o.look, this.cur.none);
      this.r.send('a', this.pB);
      this.r.send('b', this.pB);
      const [C, D] = paint(this.cur, this.shared.land, this.o.look);
      this.r.send('tint', C);
      this.r.send('dirs', D);
      this.r.setList(this.list);
      if (this.lists) this.r.setHang(this.lists);
      this.mix = 1;
    }
    this.wake(true);
  };

  /** True while the graphics context is away. */
  get contextLost(): boolean {
    return this.lost;
  }

  private events(): void {
    const c = this.cv;
    c.style.touchAction = 'pan-y';
    c.addEventListener('pointerdown', (e) => {
      this.drag = { x: e.clientX, y: e.clientY, lo: this.view.lon, la: this.view.lat, m: 0, t: e.timeStamp, px: e.clientX };
      c.setPointerCapture(e.pointerId);
      this.vx = 0;
      this.wake(true);
    });
    c.addEventListener('pointermove', (e) => {
      const d = this.drag;
      if (!d) return;
      const k = 57.3 / (this.r.geo.s * 0.5 * this.view.zoom);
      d.m = Math.max(d.m, Math.hypot(e.clientX - d.x, e.clientY - d.y));
      this.view.lon = d.lo - (e.clientX - d.x) * k;
      if (e.pointerType !== 'touch') this.view.lat = Math.max(-80, Math.min(80, d.la + (e.clientY - d.y) * k));
      const dt = (e.timeStamp - d.t) / 1000;
      if (dt > 0.02) {
        d.v = (-(e.clientX - d.px) * k) / dt;
        d.t = e.timeStamp;
        d.px = e.clientX;
      }
      this.wake(true);
    });
    const up = (e: PointerEvent) => {
      const d = this.drag;
      this.drag = null;
      if (!d) return;
      if (d.m < 5 && e.type === 'pointerup') this.onPick?.(this.pick(e.clientX, e.clientY));
      else if (!this.still && e.timeStamp - d.t < 90) this.vx = Math.max(-140, Math.min(140, d.v || 0));
      this.wake(true);
    };
    c.addEventListener('pointerup', up);
    c.addEventListener('pointercancel', up);
    c.addEventListener('lostpointercapture', up);
    c.addEventListener('keydown', (e) => {
      const k = ({ ArrowLeft: [-8, 0], ArrowRight: [8, 0], ArrowUp: [0, 6], ArrowDown: [0, -6] } as Record<string, [number, number]>)[e.key];
      if (k) {
        e.preventDefault();
        this.view.lon += k[0];
        this.view.lat = Math.max(-80, Math.min(80, this.view.lat + k[1]));
        this.wake(true);
      }
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        const b = c.getBoundingClientRect();
        this.onPick?.(this.pick(b.left + (b.width * (1 + this.view.cx)) / 2, b.top + (b.height * (1 - this.view.cy)) / 2));
      }
    });
  }

  /** The place under a point of the screen, or null off the globe. */
  pick(X: number, Y: number): GlobeReading | null {
    const b = this.cv.getBoundingClientRect(), g = this.r.geo;
    const x = ((((X - b.left) / b.width) * 2 - 1 - this.view.cx) * g.vw) / this.view.zoom;
    const y = ((1 - ((Y - b.top) / b.height) * 2 - this.view.cy) * g.vh) / this.view.zoom;
    const rr = Math.hypot(x, y);
    if (rr > 1) return null;
    const z = Math.sqrt(1 - rr * rr);
    const M = GlobeRenderer.rot(this.view.lon, this.view.lat);
    const v = [M[0]! * x + M[1]! * y + M[2]! * z, M[3]! * x + M[4]! * y + M[5]! * z, M[6]! * x + M[7]! * y + M[8]! * z];
    const P = this.shared.P;
    let n = 0, d = -2;
    for (let i = 0; i < N6; i++) {
      const q = P[i * 3]! * v[0]! + P[i * 3 + 1]! * v[1]! + P[i * 3 + 2]! * v[2]!;
      if (q > d) {
        d = q;
        n = i;
      }
    }
    return this.read(n);
  }

  /** The waves at level-6 point n in the step shown now. */
  read(n: number): GlobeReading | null {
    const S = this.cur;
    if (!S) return null;
    const P = this.shared.P;
    if (this.shared.land.land[n]) return { land: true, n };
    if (S.none[n]) return { land: false, n, none: true };
    const D = [S.D[n * 3]!, S.D[n * 3 + 1]!, S.D[n * 3 + 2]!];
    const e = [P[n * 3 + 2]!, 0, -P[n * 3]!];
    const l = Math.hypot(e[0]!, e[2]!) || 1;
    const E = (D[0]! * e[0]! + D[2]! * e[2]!) / l;
    const N = D[1]! / Math.sqrt(Math.max(0.01, 1 - P[n * 3 + 1]! ** 2));
    return { land: false, n, none: false, h: S.H[n]!, t: S.T[n]!, from: Math.round(((Math.atan2(-E, -N) * 180) / Math.PI + 360) / 45) % DIRECTIONS };
  }

  stop(): void {
    this.dead = true;
    clearTimeout(this.lostTimer);
    document.removeEventListener('visibilitychange', this.onVisible);
    cancelAnimationFrame(this.raf);
    this.io?.disconnect();
    this.ro?.disconnect();
    this.link.leave();
  }
}

function push(a: number[], v: number) {
  a.push(v);
  if (a.length > 300) a.shift();
}
