<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue';
import { globeShared } from '../lib/globeData';
import { HexGlobe } from '../lib/hexGlobe';
import { fill } from '../lib/template';
import { FIRST_STEP_SECONDS, timeMs } from '../lib/globeTiming';
import { HOUR, nearestMoment } from '../data/timeline';
import { text as c } from '../content';
import type { GlobeReading } from '../types/GlobeReading';
import type { GlobeShared } from '../types/GlobeShared';
import type { GlobeSwitch } from '../types/GlobeSwitch';

/**
 * The globe with its five switches, the colour limit, the reading of a place and the time controls. The text reads at
 * once; the globe fades in when the worker has the first moment ready.
 */
const url = (file: string) => new URL(import.meta.env.BASE_URL + file, location.href).href;
/** From this width the globe stands beside the text; below it, between the text and the switches. */
const WIDE = 1201;
const DAY = 24 * HOUR;

type Key = GlobeSwitch['key'];
const on = ref<Record<Key, boolean>>({ time: true, size: true, rise: true, move: true, color: false });
const data = shallowRef<Pick<GlobeShared, 'kind' | 'run' | 'moments'> | null>(null);
const step = ref(0);
/** The step on the globe; it follows `step` once its waves are loaded. */
const shown = ref(-1);
const speed = ref(1);
const now = ref(Date.now());
const limit = ref(5);
const say = ref(c.pickHint);
const lit = ref(false);
const none = ref(false);
const cv = ref<HTMLCanvasElement | null>(null);
const slot = ref<HTMLElement | null>(null);
let g: HexGlobe | null = null;
let picked = -1;
let tk = 0;
let clock = 0;
let gone = false;
let wide: MediaQueryList | null = null;
let ro: ResizeObserver | null = null;

const last = computed(() => Math.max(1, (data.value?.moments.length ?? 1) - 1));
const real = computed(() => !!data.value && data.value.kind !== 'made-up');
const nowStep = computed(() => (data.value ? nearestMoment(data.value.moments.map((m) => m.time), now.value) : 0));

const format = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...o });
const dayName = format({ weekday: 'short', day: 'numeric', month: 'short' });
const weekday = format({ weekday: 'short' });
const hour = format({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const full = (t: number) => `${dayName.format(t).replace(',', '')}, ${hour.format(t)} UTC`;

const when = computed(() => {
  const m = data.value?.moments[step.value];
  if (!m) return '';
  if (real.value) return full(m.time);
  return fill(c.madeUpWhen, { d: Math.floor(m.lead / 24) + 1, hh: String(m.lead % 24).padStart(2, '0') });
});
/** "now", "in 9 hours", "2 days ago". */
const relative = computed(() => {
  const m = data.value?.moments[step.value];
  if (!m || !real.value) return '';
  if (step.value === nowStep.value) return 'now';
  const h = Math.round((m.time - now.value) / HOUR), a = Math.abs(h);
  const d = Math.floor(a / 24), r = a % 24;
  const words = [d ? `${d} day${d > 1 ? 's' : ''}` : '', r ? `${r} hour${r > 1 ? 's' : ''}` : ''].filter(Boolean).join(' ') || 'less than an hour';
  return h < 0 ? `${words} ago` : `in ${words}`;
});
const loading = computed(() => !!data.value && lit.value && shown.value !== step.value);
const limitText = computed(() => fill(c.limitOut, { n: limit.value }));
const status = computed(() => {
  const d = data.value;
  if (!d) return c.loading;
  if (d.kind === 'made-up') return c.madeUp;
  const text = d.kind === 'direct' ? c.runDirect : now.value - d.run > 30 * HOUR ? c.runOld : c.run;
  return fill(text, { run: full(d.run) });
});

/** Places on the line under the slider, 0..1: every midnight (UTC), and now. */
const share = (t: number) => {
  const m = data.value!.moments;
  return (t - m[0]!.time) / (m[m.length - 1]!.time - m[0]!.time);
};
const days = computed(() => {
  if (!data.value || !real.value) return [];
  const m = data.value.moments;
  const out: { at: number; name: string }[] = [];
  for (let t = Math.ceil(m[0]!.time / DAY) * DAY; t <= m[m.length - 1]!.time; t += DAY) out.push({ at: share(t), name: weekday.format(t) });
  return out;
});
const nowAt = computed(() => (real.value ? Math.max(0, Math.min(1, share(now.value))) : 0));

function tell(p: GlobeReading | null) {
  say.value = !p ? c.pickHint : p.land ? c.land : p.none ? c.noData : fill(c.waves, { h: p.h.toFixed(1), t: Math.round(p.t), from: c.directions[p.from]! });
}

/**
 * Time: each step shows for the chosen number of seconds, counted from when its waves are on the globe, to the end and
 * then from the start. `first`: the visitor just pressed Play, so the next step comes sooner. Off screen time stands still.
 */
function tick(first = false) {
  clearTimeout(tk);
  if (!on.value.time || !g || !g.seenNow) return;
  const seconds = c.speeds[speed.value]!.seconds;
  tk = window.setTimeout(
    () => {
      if (g && g.seenNow && on.value.time) go(step.value >= last.value ? 0 : step.value + 1);
    },
    timeMs(first ? Math.min(FIRST_STEP_SECONDS, seconds) : seconds),
  );
}

function go(s: number) {
  clearTimeout(tk);
  step.value = s;
  g?.to(s);
}

function flip(k: Key) {
  on.value[k] = !on.value[k];
  const v = on.value[k];
  if (!g) return;
  if (k === 'time') tick(true);
  if (k === 'size') g.set({ mode: v ? 'size' : 'even' });
  if (k === 'rise') g.set({ look: look() });
  if (k === 'move') g.set({ move: v });
  if (k === 'color') g.set({ look: look() });
}

/** Choosing a moment stops the time there. */
function stopAt(s: number) {
  on.value.time = false;
  now.value = Date.now();
  go(s);
}

function setSpeed(i: number) {
  speed.value = i;
  tick();
}

function onLimit(e: Event) {
  limit.value = +(e.target as HTMLInputElement).value;
  if (on.value.color) g?.set({ look: look() });
}

const viewFor = (w: boolean) => (w ? { cx: 0.47, cy: 0.04, zoom: 0.82 } : { cx: 0, cy: 0, zoom: 0.93 });
/** The layout the globe's place was last set for (wide or narrow). */
let placedWide: boolean | null = null;
/** On narrow screens the globe stands between the text and the switches. */
function place() {
  if (!cv.value || !slot.value || !wide) return;
  const parent = cv.value.offsetParent as HTMLElement | null;
  cv.value.style.top = wide.matches || !parent ? '' : `${slot.value.getBoundingClientRect().top - parent.getBoundingClientRect().top}px`;
  if (!g) return;
  if (placedWide !== wide.matches) {
    placedWide = wide.matches;
    Object.assign(g.view, viewFor(wide.matches));
  }
  g.wake(true);
}

/** The globe cannot be drawn: show the 2022 picture and say why. */
function fallBack(sentence: string) {
  g?.stop();
  g = null;
  clearTimeout(tk);
  on.value.time = false;
  none.value = true;
  say.value = sentence;
  lit.value = true;
  shown.value = step.value;
}

/** What the switches show now: the globe always starts with it, even when they were changed before it was ready. */
function look() {
  return { rise: on.value.rise, color: on.value.color ? ('height' as const) : ('none' as const), limit: limit.value };
}

onMounted(async () => {
  wide = matchMedia(`(min-width: ${WIDE}px)`);
  wide.addEventListener('change', place);
  place();
  ro = new ResizeObserver(() => place());
  if (slot.value) ro.observe(slot.value.parentElement!);
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) on.value.time = false;
  let shared: GlobeShared;
  try {
    shared = await globeShared(url('land.bin'), url('data/'));
  } catch {
    if (!gone) fallBack(c.loadFailed);
    return;
  }
  if (gone) return;
  data.value = { kind: shared.kind, run: shared.run, moments: shared.moments };
  now.value = Date.now();
  clock = window.setInterval(() => (now.value = Date.now()), 60e3);
  step.value = real.value ? nowStep.value : 8;
  placedWide = wide.matches;
  g = HexGlobe.create(cv.value!, shared, { view: { lon: -42, lat: 34, fit: 1, ...viewFor(wide.matches) }, step: step.value, mode: on.value.size ? 'size' : 'even', look: look(), move: on.value.move, rock: 0, fade: 0.9, even: true });
  if (!g) {
    fallBack(c.noGlobe);
    return;
  }
  // For the browser test.
  (cv.value as HTMLCanvasElement & { hexGlobe?: HexGlobe }).hexGlobe = g;
  g.onReady = () => (lit.value = true);
  g.onPick = (p) => {
    picked = p && !p.land ? p.n : -1;
    tell(p);
  };
  g.onStep = () => {
    shown.value = g!.stepNo;
    // The sentence follows when time moves on.
    if (picked >= 0) tell(g!.read(picked));
    else if (say.value === c.stepFailed) say.value = c.pickHint;
    if (shown.value === step.value) tick();
  };
  g.onStepFailed = () => {
    say.value = c.stepFailed;
    lit.value = true;
    // While time runs, go on to the next moment.
    tick();
  };
  // Too slow even after drawing less: Time and Motion go off as if the visitor had switched them.
  g.onTooSlow = () => {
    on.value.time = false;
    on.value.move = false;
    clearTimeout(tk);
  };
  g.onFail = () => fallBack(c.loadFailed);
  g.onSeen = (seen) => {
    if (seen) tick();
    else clearTimeout(tk);
  };
});

onBeforeUnmount(() => {
  gone = true;
  clearTimeout(tk);
  clearInterval(clock);
  wide?.removeEventListener('change', place);
  ro?.disconnect();
  g?.stop();
});
</script>

<template>
  <canvas
    ref="cv"
    class="globe"
    :class="{ lit, none }"
    :style="none ? { backgroundImage: `url('${url('globe-2022.jpg')}')` } : undefined"
    tabindex="0"
    role="application"
    :aria-label="c.globeLabel"
  ></canvas>
  <div class="gt">
    <slot />
    <div class="gw">
      <h1 class="h1">{{ c.heading }}</h1>
      <p class="intro">{{ c.intro }}</p>
      <div ref="slot" class="slot"></div>
      <ul class="dm">
        <li v-for="s in c.switches" :key="s.key">
          <button type="button" role="switch" class="sw1" :aria-checked="on[s.key]" @click="flip(s.key)"><i></i><b>{{ s.name }}</b><span>{{ s.text }}</span></button>
        </li>
      </ul>
      <div class="lim" :hidden="!on.color">
        <input type="range" min="1" max="10" step="0.5" :value="limit" :aria-label="c.limitLabel" @input="onLimit" />
        <output>{{ limitText }}</output>
      </div>
    </div>
    <p class="say" aria-live="polite">{{ say }}</p>
    <div class="tm">
      <div class="keys">
        <button type="button" class="gb play" :disabled="!data || none" @click="flip('time')">{{ on.time ? c.pause : c.play }}</button>
        <button v-if="real" type="button" class="gb" :disabled="none" @click="stopAt(nowStep)">{{ c.now }}</button>
        <div class="speed" role="group" :aria-label="c.speedLabel">
          <button v-for="(s, i) in c.speeds" :key="s.label" type="button" :aria-pressed="speed === i" @click="setSpeed(i)">{{ s.label }}</button>
        </div>
      </div>
      <div class="line">
        <input
          type="range"
          min="0"
          :max="last"
          step="1"
          :value="step"
          :disabled="!data || none"
          :aria-label="c.timeLabel"
          :aria-valuetext="[when, relative].filter(Boolean).join(', ')"
          @input="stopAt(+($event.target as HTMLInputElement).value)"
        />
        <div v-if="real" class="days" aria-hidden="true">
          <i class="past" :style="{ width: `${nowAt * 100}%` }"></i>
          <span v-for="d in days" :key="d.at" class="day" :class="{ edge: d.at > 0.97 }" :style="{ left: `${d.at * 100}%` }">{{ d.name }}</span>
          <b :style="{ left: `${nowAt * 100}%` }"></b>
        </div>
      </div>
      <p class="when" :class="{ loading }">
        <output>{{ when }}</output>
        <span>{{ loading ? c.loading : relative }}</span>
      </p>
    </div>
    <p class="status" :class="{ warn: data?.kind === 'made-up' }">{{ status }}</p>
  </div>
</template>

<style scoped>
.globe {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  opacity: 0;
  transition: opacity 0.8s;
  cursor: grab;
  outline: none;
}
.globe.lit {
  opacity: 1;
}
.globe:active {
  cursor: grabbing;
}
.globe:focus-visible {
  outline: 3px solid #f4f8fb !important;
  outline-offset: -6px;
}
.globe.none {
  background: right center / auto 100% no-repeat;
}
.gt {
  position: relative;
  pointer-events: none;
  height: 100%;
  display: flex;
  flex-direction: column;
}
.gt :deep(a),
.gt button,
.gt input,
.gt label {
  pointer-events: auto;
}
.gw {
  /* The design measures the column without its padding. */
  width: calc(min(38%, 490px) + var(--p));
  padding: 26px 0 0 var(--p);
  flex: 1;
}
.h1 {
  margin: 0;
  font-family: var(--display);
  font-weight: 900;
  letter-spacing: -0.02em;
  font-size: clamp(42px, 5vw, 68px);
  line-height: 0.96;
  text-wrap: balance;
}
.intro {
  margin: 18px 0 0;
  font-size: 20px;
}
.dm {
  list-style: none;
  margin: 26px 0 0;
  padding: 0;
  border-top: 1px solid #8c8c8c;
}
.dm li {
  border-bottom: 1px solid #8c8c8c;
  display: flex;
  align-items: center;
  gap: 16px;
  min-height: 52px;
}
.sw1 {
  font: inherit;
  color: inherit;
  background: none;
  border: 0;
  padding: 0;
  display: flex;
  align-items: center;
  gap: 16px;
  text-align: left;
  cursor: pointer;
  min-height: 52px;
  flex: 1;
}
.sw1 b {
  font-weight: 600;
  font-size: 19px;
  min-width: 8.1em;
}
.sw1 span {
  color: #e2e2e2;
}
.sw1 i {
  flex: none;
  width: 44px;
  height: 26px;
  border-radius: 99px;
  background: #2b2b2b;
  border: 2px solid #b9b9b9;
  box-sizing: border-box;
  position: relative;
}
.sw1 i::after {
  content: '';
  position: absolute;
  left: 3px;
  top: 3px;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: #b9b9b9;
  transition: left 0.2s;
}
.sw1[aria-checked='true'] i {
  background: #f4f8fb;
  border-color: #f4f8fb;
}
.sw1[aria-checked='true'] i::after {
  left: 21px;
  background: #1e1e1e;
}
.lim {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 0 0 14px 60px;
  border-bottom: 1px solid #8c8c8c;
  margin-top: -1px;
}
.lim[hidden] {
  display: none;
}
.lim input {
  flex: 1;
  min-width: 0;
  accent-color: #f58a3c;
  height: 32px;
}
.lim output {
  font-weight: 600;
  min-width: 9.5em;
  font-variant-numeric: tabular-nums;
}
.tm {
  display: flex;
  align-items: center;
  gap: 28px;
  padding: 0 var(--p);
}
.keys {
  display: flex;
  gap: 12px;
  align-items: center;
}
.play {
  min-width: 5.6em;
}
.speed {
  display: flex;
  border: 2px solid #b9b9b9;
  border-radius: 999px;
  overflow: hidden;
  background: #2b2b2b;
}
.speed button {
  font: inherit;
  color: inherit;
  background: none;
  border: 0;
  min-height: 44px;
  padding: 6px 14px;
  cursor: pointer;
}
.speed button:focus-visible {
  outline-offset: -4px;
}
.speed button[aria-pressed='true'] {
  background: #f4f8fb;
  color: #1e1e1e;
  font-weight: 600;
}
.speed button[aria-pressed='true']:focus-visible {
  outline-color: #1e1e1e;
}
.line {
  flex: 1;
  min-width: 0;
  padding-top: 14px;
}
.line input {
  display: block;
  width: 100%;
  margin: 0;
  height: 28px;
  accent-color: #f4f8fb;
}
/* The slider's handle stops half its width before the ends, and so do the days. */
.days {
  position: relative;
  height: 30px;
  margin: 0 8px;
  border-top: 2px dashed #8c8c8c;
}
.days i {
  position: absolute;
  left: 0;
  top: -2px;
  border-top: 2px solid #f4f8fb;
}
.days b {
  position: absolute;
  top: -7px;
  width: 2px;
  height: 12px;
  margin-left: -1px;
  background: #f4f8fb;
}
.day {
  position: absolute;
  top: 0;
  padding: 3px 0 0 5px;
  font-size: 14px;
  line-height: 1.3;
  color: #e2e2e2;
  border-left: 1px solid #8c8c8c;
}
.day.edge {
  color: transparent;
}
.when {
  margin: 0;
  min-width: 13.6em;
  line-height: 1.35;
  font-variant-numeric: tabular-nums;
}
.when output {
  display: block;
  font-weight: 600;
}
.when span {
  display: block;
  min-height: 1.35em;
  color: #e2e2e2;
}
.when.loading output {
  opacity: 0.65;
}
.status {
  margin: 10px 0 0;
  padding: 0 var(--p) 22px;
  font-size: 16px;
  color: #e2e2e2;
}
.status.warn {
  font-weight: 600;
  color: #ffb27a;
}
.gb:disabled {
  opacity: 0.5;
  cursor: default;
}
.gb {
  font: inherit;
  font-weight: 600;
  cursor: pointer;
  color: #f4f8fb;
  background: #2b2b2b;
  border: 2px solid #b9b9b9;
  border-radius: 999px;
  min-height: 48px;
  padding: 8px 22px;
}
.say {
  position: absolute;
  right: var(--p);
  bottom: 146px;
  max-width: 360px;
  margin: 0;
  background: rgba(20, 20, 20, 0.82);
  border-radius: 14px;
  padding: 12px 16px;
  font-weight: 600;
}
@media (prefers-reduced-motion: reduce) {
  .globe {
    transition: none;
  }
  .sw1 i::after {
    transition: none;
  }
}
@media (max-width: 1200px) {
  .globe {
    height: 560px;
    bottom: auto;
  }
  .slot {
    height: 560px;
  }
  .gw {
    width: auto;
    padding: 26px var(--p) 0;
    flex: none;
  }
  .dm {
    margin-top: 8px;
  }
  .sw1 {
    gap: 12px;
  }
  .sw1 b {
    min-width: 7.4em;
    font-size: 18px;
  }
  .sw1 span {
    font-size: 16px;
  }
  .lim {
    padding-left: 0;
    flex-wrap: wrap;
  }
  .lim input {
    flex: 1 0 100%;
  }
  .tm {
    padding-top: 20px;
    gap: 10px 20px;
    flex-wrap: wrap;
  }
  .line {
    order: 3;
    flex: 1 0 100%;
    padding-top: 0;
  }
  .say {
    position: static;
    margin: 18px var(--p) 0;
    max-width: none;
  }
}
@media (max-width: 700px) {
  .globe,
  .slot {
    height: 390px;
  }
  .keys {
    gap: 8px;
    width: 100%;
    flex-wrap: wrap;
  }
  .gb {
    padding: 8px 14px;
    font-size: 16px;
  }
  .play {
    min-width: 5em;
  }
  .speed button {
    padding: 6px 9px;
    font-size: 16px;
  }
  .day {
    font-size: 13px;
    padding-left: 3px;
  }
}
</style>
