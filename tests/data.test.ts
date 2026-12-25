import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildGrid, cellAt, N6 } from '../src/lib/globeGrid';
import { readLand } from '../src/lib/globeLand';
import { cellSlots, chooseCells } from '../src/lib/globeCells';
import { transitionList } from '../src/lib/globeHang';
import { hexagonAt } from '../src/lib/globeMark';
import { cornerTexture } from '../src/lib/globeTextures';
import { phaseOf, seaState } from '../src/lib/globeSeaState';
import { readGrib } from '../src/data/grib';
import { frameStep, gunzip, gzip, NONE, packFrame } from '../src/data/frame';
import { buildSampler, resample } from '../src/data/resample';
import { HOUR, nearestMoment, recentRuns, stamp, timeline } from '../src/data/timeline';
import type { GlobeGrid } from '../src/types/GlobeGrid';

const file = (p: string) => new Uint8Array(readFileSync(new URL(p, import.meta.url)));
let g: GlobeGrid;
let land: Uint8Array;
beforeAll(() => {
  g = buildGrid();
  land = readLand(file('../public/land.bin')).land;
});
const place = (lat: number, lon: number): [number, number, number] => {
  const a = (lat * Math.PI) / 180, o = (lon * Math.PI) / 180;
  return [Math.cos(a) * Math.cos(o), Math.sin(a), -Math.cos(a) * Math.sin(o)];
};
/** Which sea hexagon (in frame order) level-6 cell i is. */
const seaNo = (i: number) => i - land.subarray(0, i).reduce((s, v) => s + v, 0);

describe('GRIB2', () => {
  it('reads wave heights bit for bit as ECMWF’s own ecCodes does', () => {
    const f = readGrib(file('./fixtures/swh.grib2'));
    expect([f.parameter, f.ni, f.nj, f.lon0, f.step]).toEqual(['10.0.3', 1440, 721, 180, 0.25]);
    // The hash of the values ecCodes 2.51.0 gives for this message, with -9999 for "none".
    const v = f.values.map((x) => (Number.isNaN(x) ? -9999 : x));
    expect(createHash('sha256').update(new Uint8Array(v.buffer)).digest('hex')).toBe('4e8ff23df35d9337526b8fd699a7d317ec5bf6f711604e1b7ef6b888d25e5646');
  });
  it('refuses a message that is cut off or something else', () => {
    const b = file('./fixtures/swh.grib2');
    expect(() => readGrib(b.subarray(0, 200000))).toThrow(/cut off/);
    expect(() => readGrib(new Uint8Array(100))).toThrow(/not a GRIB2/);
  });
});

describe('hexagons', () => {
  const grid = { ni: 1440, nj: 721, lon0: 180, step: 0.25 };
  /** A made-up field from a function of latitude and longitude. */
  const field = (f: (lat: number, lon: number) => number) => {
    const v = new Float32Array(1440 * 721);
    for (let r = 0; r < 721; r++) for (let c = 0; c < 1440; c++) v[r * 1440 + c] = f(90 - r / 4, ((c / 4 + 360) % 360) - 180);
    return v;
  };
  it('takes the grid points around each hexagon, over the date line and the pole too', () => {
    const s = buildSampler(g.P, land, grid);
    const f = resample(s, field((lat, lon) => 5 + lat / 30 + Math.cos((lon * Math.PI) / 180)), field(() => 8), field(() => 350));
    let worst = 0;
    for (let i = 0, k = 0; i < N6; i++) {
      if (land[i]) continue;
      const lat = (Math.asin(g.P[i * 3 + 1]!) * 180) / Math.PI;
      const lon = Math.atan2(-g.P[i * 3 + 2]!, g.P[i * 3]!);
      if (Math.abs(lat) < 85) worst = Math.max(worst, Math.abs(f.height[k]! - (5 + lat / 30 + Math.cos(lon))));
      expect(f.height[k]).toBeGreaterThan(0);
      k++;
    }
    expect(worst).toBeLessThan(0.03);
  });
  it('directions around north average to north, and empty sea stays empty', () => {
    const s = buildSampler(g.P, land, grid);
    const f = resample(s, field((lat) => (lat > 0 ? 2 : NaN)), field(() => 8), field((_, lon) => (Math.round(lon * 4) % 2 ? 350 : 10)));
    const north = seaNo(cellAt(g, place(30, -40))), south = seaNo(cellAt(g, place(-30, -20)));
    const d = f.from[north]!;
    expect(Math.min(d, 360 - d)).toBeLessThan(3);
    expect(f.height[south]).toBeNaN();
    expect(packFrame(f)[south]).toBe(NONE);
  });
  it('waves from the west travel east; from the north, south', async () => {
    const n = N6 - land.reduce((s, v) => s + v, 0);
    for (const [from, east, north] of [[270, 1, 0], [0, 0, -1], [90, -1, 0]] as const) {
      const b = await gunzip(await gzip(packFrame({ height: new Float32Array(n).fill(3.2), period: new Float32Array(n).fill(9.4), from: new Float32Array(n).fill(from) })));
      const w = frameStep(b, g.P, land);
      const i = cellAt(g, place(40, -40)), o = (-40 * Math.PI) / 180;
      const e = w.direction[i * 3]! * -Math.sin(o) + w.direction[i * 3 + 2]! * -Math.cos(o);
      expect(e).toBeCloseTo(east, 1);
      expect(w.direction[i * 3 + 1]! / Math.cos((40 * Math.PI) / 180)).toBeCloseTo(north, 1);
      expect(w.height[i]).toBeCloseTo(3.2);
      expect(w.period[i]).toBeCloseTo(9.4);
    }
  });
});

describe('real sea on the globe', () => {
  it('two real moments: finite everywhere, all sizes of hexagon, no list of surfaces cut off', async () => {
    const slots = cellSlots(g);
    const a = seaState(g, land, frameStep(await gunzip(file('./fixtures/frame-a.bin')), g.P, land));
    const b = seaState(g, land, frameStep(await gunzip(file('./fixtures/frame-b.bin')), g.P, land), phaseOf(a));
    for (const s of [a, b]) for (const v of [s.H, s.T, s.D, s.F]) expect(v.every(Number.isFinite)).toBe(true);
    const A = chooseCells(g, land, a, 'size', slots), B = chooseCells(g, land, b, 'size', slots);
    for (const l of [2, 3, 4, 5] as const) expect(A.on[l]!.some((v) => v)).toBe(true);
    const t = transitionList(g, land, slots, A, B, { previous: null, now: false, rock: false });
    expect(t.crowd).toBe(0);
    // Boats and triangles come from the View tab.
    const tri = chooseCells(g, land, b, 'tri', slots);
    expect(transitionList(g, land, slots, A, B, { previous: null, now: false, rock: true }).crowd).toBe(0);

    // The middle of every hexagon in use finds that hexagon, during a change as well, and any other place finds one near it.
    const corners = cornerTexture(g, slots).data;
    const middle = (o: number): [number, number, number] => {
      const m = [0, 1, 2].map((c) => [0, 1, 2, 3, 4, 5].reduce((s, k) => s + corners[(o + k) * 4 + c]!, 0));
      const l = Math.hypot(...m);
      return m.map((x) => x / l) as [number, number, number];
    };
    // Where a small one's middle lies on the edge of a larger one, the larger one (a lower slot) is on top and wins.
    for (const change of [t, transitionList(g, land, slots, B, tri, { previous: null, now: false, rock: false })]) {
      let own = 0, all = 0;
      for (let i = 0; i < change.list.length; i += 6 * 97) {
        const slot = change.list[i + 1]! & 1048575, mode = (change.list[i + 1]! >>> 20) & 7;
        const at = hexagonAt(change.list, corners, middle(slot));
        const found = mode === 1 || mode === 3 ? at.leaves : at.stays;
        all++;
        if (found === i) own++;
        else expect(change.list[found + 1]! & 1048575).toBeLessThan(slot);
      }
      expect(own / all).toBeGreaterThan(0.9);
    }
    for (let i = 0; i < 400; i++) {
      const y = 1 - (2 * i + 1) / 400, r = Math.sqrt(1 - y * y);
      expect(hexagonAt(t.list, corners, [r * Math.cos(i * 2.4), y, r * Math.sin(i * 2.4)]).stays).toBeGreaterThanOrEqual(0);
    }
  });
});

describe('timeline', () => {
  const run = Date.UTC(2026, 11, 25, 6);
  it('96 hours back to 144 ahead, every 3 hours; the past from the runs of that time', () => {
    const t = timeline(run);
    expect(t.length).toBe(81);
    expect(stamp(t[0]!.time)).toBe('2026122106');
    expect(stamp(t[80]!.time)).toBe('2026123106');
    for (const m of t) {
      expect(m.time).toBe(m.run + m.lead * HOUR);
      expect(m.time < run ? m.lead < 6 : m.run === run).toBe(true);
    }
  });
  it('finds the newest possible runs and the moment nearest to now', () => {
    const now = Date.UTC(2026, 11, 25, 14, 20);
    expect(recentRuns(now, 3).map(stamp)).toEqual(['2026122512', '2026122506', '2026122500']);
    const t = timeline(run).map((m) => m.time);
    expect(stamp(t[nearestMoment(t, now)]!)).toBe('2026122515');
  });
});
