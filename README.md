# Hexagonal Waves

A globe of hexagons that shows the real waves at sea, from four days back to six days ahead. Size is the time between waves, height is wave height, and motion is where they're going. Live ECMWF data, right in your browser.

**[Open the globe](https://mwmckenzie.github.io/hexagonal-waves/)**

![The globe](public/preview.jpg)

Pick a hexagon to read its waves. The *View* tab goes to places, zooms (also with two fingers, Ctrl and the wheel, or + and -), and switches to triangles or rocking boats. The triangles work as the hexagons do: along the coast each is a sixth of a hexagon, and four at a time they join into larger ones where the time between waves is longer.

Larger hexagons stand for a longer time between waves, higher ones for higher waves, and they move the way the waves go. The globe comes from [a hackathon project of 2022](https://mwmckenzie.github.io/hexagon-globe/), where its storms are made up. Here they are real.

## The data

[ECMWF's open data](https://www.ecmwf.int/en/forecasts/datasets/open-data): significant wave height (`swh`), mean wave period (`mwp`) and mean wave direction (`mwd`) of the IFS wave forecast, on a 0.25 degree grid.

| Part of the time slider | Where it comes from |
| --- | --- |
| 96 hours back | the first hours (0 and 3) of each six-hourly forecast of that time |
| 144 hours ahead | the newest complete forecast, every 3 hours |

The page takes the first of these that works:

1. **Small files published with the site.** Four times a day a GitHub Action reads the newest forecast, puts it on the hexagons and publishes the site again: 81 moments of about 70 kB. Nothing is committed.
2. **ECMWF's files directly.** If the published files are missing or their forecast started more than 30 hours ago, the browser reads and decodes the GRIB2 files itself, about 1.2 MB per moment.
3. **Made-up storms**, clearly labelled, if nothing can be reached.

No keys or servers are needed. GitHub switches scheduled workflows off after 60 days without activity in a public repository. The page then goes on with the second way; to switch the schedule on again, use *Actions > Waves and site > Enable workflow*.

## Work on it

Needs Node 24 or newer.

```sh
npm install
npm run data           # reads the newest forecast into public/data (about 100 MB of downloads)
npm run dev
npm test
npm run build
npm run test:browser   # needs Chrome, and data and build first
```

| Folder | What it holds |
| --- | --- |
| `src/lib` | the globe: grids, choice of cells, WebGL2 drawing, worker |
| `src/data` | ECMWF's files: GRIB2 and CCSDS decoder, hexagon averages, frame format, timeline |
| `src/components`, `src/content.ts` | the page and its texts |
| `scripts/build-data.ts` | makes the published files |

## Credits

Code: GPL-3.0, see [LICENSE](LICENSE). Contains ECMWF open data, © ECMWF, changed for this globe, used under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/); ECMWF is not responsible for this use of it. Earth: NASA Blue Marble. Coastlines: Natural Earth. Fonts: Red Hat Display and Red Hat Text (SIL Open Font License).

Made for exploring. Please don't navigate by it.
