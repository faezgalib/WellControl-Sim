// Keep in sync with version.json (checked by tests).
export const APP_VERSION = '0.2.6';
export const RELEASE_DATE = '2026-12-15';
export const RELEASE_NOTES = [
  { v: '0.2.6', notes: 'Choke response: casing pressure answers at once, drill pipe pressure after about 1 s per 1,000 ft. Smoother gas at the choke (gas-cut mud, not slugs). Flow paddle reads 40-50 % at drilling rate. Optional choke, gas and pump sounds.' },
  { v: '0.2.5', notes: 'Flow check at the end of the kill (15 min, well static ends the exercise). Fixes: kill mud reaches surface at 1 cycle (casing pressure near zero at the end of the kill); fully open choke loss ~15 psi instead of ~55 psi; 1 cycle strokes = surface-to-bit + bottoms-up.' },
  { v: '0.2.4', notes: 'Smoother gas at surface, fine choke steps (±0.2 %), auto 2× at key moments, Skip to next event, Coaching Mode and red colour for new influx during the kill.' },
  { v: '0.2.3', notes: 'No kill mud mixing step: the kill pit is ready with the KMW from your kill sheet as soon as you accept it.' },
  { v: '0.2.2', notes: 'Coaching Mode warnings (shut-in mistakes, casing pressure near MAASP with gas below the shoe), stroke milestones on the panel, 30× speed.' },
  { v: '0.2.1', notes: 'Feels like an installed app (no pull-to-refresh), better layout on phones, notes on supported devices.' },
  { v: '0.2.0', notes: 'New home screen, presets on New simulation, More tab with units, backup, update check and an affiliation disclaimer.' },
  { v: '0.1.0', notes: 'Surface vertical kill: WBM/OBM, Driller\'s and Wait & Weight, kill sheet, debrief, history.' },
];
