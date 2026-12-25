import type { GlobeSwitch } from './types/GlobeSwitch';

/** Every text on the page. {placeholders} are filled by the components. */
export const text = {
  site: 'Hexagonal Waves',
  links: [
    { label: 'The 2022 story', href: 'https://mwmckenzie.github.io/hexagon-globe/' },
    { label: 'Source code', href: 'https://github.com/mwmckenzie/hexagonal-waves' },
  ],
  globeLabel: 'A globe made of hexagons that shows the waves at sea. Arrow keys turn it, Enter reads out the middle.',
  heading: 'The waves at sea, right\u00a0now',
  intro: 'Real waves from ECMWF’s forecast, four days back and six days ahead. Spin the globe, pick a hexagon, or switch things off and on.',
  switches: [
    { key: 'time', name: 'Time', text: 'the forecast moves on' },
    { key: 'size', name: 'Hexagon size', text: 'time between waves' },
    { key: 'rise', name: 'Hexagon height', text: 'height of the waves' },
    { key: 'move', name: 'Motion', text: 'where the waves are going' },
    { key: 'color', name: 'Color', text: 'high waves turn orange' },
  ] satisfies GlobeSwitch[],
  limitLabel: 'Color waves higher than this many meters',
  limitOut: 'Higher than {n} m',
  pickHint: 'Pick any hexagon to read its waves.',
  land: 'That is land. No waves here.',
  noData: 'The wave model leaves this place out, so there is nothing to read here.',
  waves: 'Waves of {h} m, {t} seconds apart, coming from the {from}.',
  directions: ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'],
  pause: 'Pause',
  play: 'Play',
  now: 'Now',
  speedLabel: 'Speed',
  speeds: [
    { label: 'Slow', seconds: 8 },
    { label: 'Medium', seconds: 4 },
    { label: 'Fast', seconds: 1.5 },
  ],
  timeLabel: 'Time, from four days ago to six days ahead',
  loading: 'Loading the waves…',
  stepFailed: 'The waves for this moment did not load. Try another moment, or press Play to go on.',
  noGlobe: 'This browser cannot draw the moving globe. The picture is from 2022.',
  loadFailed: 'The globe did not load. The picture is from 2022.',
  run: 'ECMWF forecast of {run}',
  runDirect: 'ECMWF forecast of {run}, read straight from ECMWF’s open data',
  runOld: 'ECMWF forecast of {run}. Newer data could not be reached.',
  madeUp: 'The real forecast could not be reached. These storms are made up.',
  madeUpWhen: 'Day {d}, {hh}:00',
  about: {
    heading: 'What you are looking at',
    items: [
      { name: 'The past', text: 'ECMWF starts a new forecast every six hours. For the past, each moment comes from the forecast that had just started, so it is the model’s best estimate of the sea at that time, not a measurement.' },
      { name: 'The future', text: 'Everything after the start of the newest forecast is that forecast, in steps of three hours. The further ahead, the less certain.' },
      { name: 'The hexagons', text: 'The smallest are about 120 km across and show the mean of the forecast inside them. Where the time between waves is longer, they join into larger ones. Small waves are drawn a little larger, so that you can see them.' },
      { name: 'The pale spots', text: 'A few places, almost all near the poles, that the wave model leaves out. The globe leaves them empty too.' },
    ],
    caution: 'Made for exploring. Please don’t navigate by it.',
  },
};
export const credits = {
  before: 'Contains ECMWF open data, ',
  ecmwf: { label: '© ECMWF', href: 'https://www.ecmwf.int/en/forecasts/datasets/open-data' },
  middle: ', changed for this globe, used under ',
  licence: { label: 'CC BY 4.0', href: 'https://creativecommons.org/licenses/by/4.0/' },
  after: '. ECMWF is not responsible for this use of it. Earth: NASA Blue Marble. Coastlines: Natural Earth.',
};
