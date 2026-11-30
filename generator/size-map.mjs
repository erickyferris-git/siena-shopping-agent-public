// Cross-brand size table for map_size (agent/sizing.mjs). Writes brands/badbirdie/synthetic/size-map.json.
//
// ILLUSTRATIVE ONLY. These are not real FootJoy, Peter Millar, lululemon, Nike Golf or G/FORE size charts. They are
// plausible values made up for the case study demo, and must be labeled that way anywhere they are shown.
// The real version is learned, not typed: across brands, Siena sees which size a shopper kept and which they returned.
//
// Each row maps a size at another brand to a position on the Bad Birdie ladder. One size means a straight match.
// Two sizes means the other brand's size sits between ours.
//
// Run: node generator/size-map.mjs   (generate.mjs also writes it)
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FIT_NOTES } from './store-config.mjs';

// Bad Birdie ladders. Waist is in inches.
export const LADDERS = {
  men: ['XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL'],
  women: ['XS', 'S', 'M', 'L', 'XL'],
  waist: ['30', '32', '34', '36', '38'],
};

export const BRANDS = {
  footjoy: { name: 'FootJoy', aliases: ['footjoy', 'fj'] },
  petermillar: { name: 'Peter Millar', aliases: ['petermillar'] },
  lululemon: { name: 'lululemon', aliases: ['lululemon', 'lulu'] },
  nikegolf: { name: 'Nike Golf', aliases: ['nikegolf', 'nike'] },
  gfore: { name: 'G/FORE', aliases: ['gfore', 'g4'] },
};

// category -> department -> brand -> { shift, note } on letter ladders, in half steps of the Bad Birdie ladder.
// shift +0.5: their size runs bigger than ours, so their L sits between our L and XL.
const LETTER = {
  tops: {
    men: {
      footjoy: [0, 'Close to Bad Birdie in tops.'],
      petermillar: [0.5, 'Peter Millar tops run roomier than ours.'],
      lululemon: [-0.5, 'lululemon tops run slimmer than ours.'],
      nikegolf: [0, 'Close to Bad Birdie in tops.'],
      gfore: [-0.5, 'G/FORE tops run slimmer than ours.'],
    },
    women: {
      footjoy: [0, 'Close to Bad Birdie in tops.'],
      petermillar: [0, 'Close to Bad Birdie in tops.'],
      lululemon: [0, 'lululemon letter sizes are close to ours.'],
      nikegolf: [0, 'Close to Bad Birdie in tops.'],
      gfore: [-0.5, 'G/FORE tops run slimmer than ours.'],
    },
  },
  outerwear: {
    men: {
      footjoy: [0.5, 'FootJoy outerwear is cut roomy to layer over.'],
      petermillar: [0, 'Close to Bad Birdie in outerwear.'],
      lululemon: [-0.5, 'lululemon outerwear runs slimmer than ours.'],
      nikegolf: [0, 'Close to Bad Birdie in outerwear.'],
      gfore: [-0.5, 'G/FORE outerwear runs slimmer than ours.'],
    },
    women: {
      footjoy: [0, 'Close to Bad Birdie in outerwear.'],
      petermillar: [0, 'Close to Bad Birdie in outerwear.'],
      lululemon: [0, 'lululemon letter sizes are close to ours.'],
      nikegolf: [0, 'Close to Bad Birdie in outerwear.'],
      gfore: [-0.5, 'G/FORE outerwear runs slimmer than ours.'],
    },
  },
  womens_bottoms: {
    women: {
      footjoy: [0, 'Close to Bad Birdie in skorts.'],
      petermillar: [0, 'Close to Bad Birdie in skorts.'],
      lululemon: [0, 'lululemon letter sizes are close to ours.'],
      nikegolf: [0, 'Close to Bad Birdie in skorts.'],
      gfore: [-0.5, 'G/FORE skorts run smaller than ours.'],
    },
  },
};

// lululemon women's numeric sizes, for tops, outerwear and bottoms.
const LULU_WOMEN_NUMERIC = { 0: ['XS'], 2: ['XS'], 4: ['S'], 6: ['S', 'M'], 8: ['M'], 10: ['L'], 12: ['L', 'XL'], 14: ['XL'] };

// Men's pants by waist, in inches added to their waist before matching ours.
const WAIST = {
  footjoy: [0, 'FootJoy waists match ours.'],
  petermillar: [0, 'Peter Millar waists match ours.'],
  lululemon: [0, 'lululemon waists match ours.'],
  nikegolf: [0, 'Nike Golf waists match ours.'],
  gfore: [-1, 'G/FORE pants run about an inch small in the waist.'],
};

const letterRows = (ladder, shift) => {
  const rows = {};
  ladder.forEach((s, i) => {
    const p = i + shift;
    const lo = ladder[Math.floor(p)], hi = ladder[Math.ceil(p)];
    if (lo && hi) rows[s] = lo === hi ? [lo] : [lo, hi];
    else if (lo || hi) rows[s] = [lo ?? hi]; // off the end of our ladder: nearest size
  });
  return rows;
};

const waistRows = (offset) => {
  const rows = {};
  for (let w = 28; w <= 40; w++) {
    const x = w + offset;
    const lo = String(Math.floor(x / 2) * 2), hi = String(Math.ceil(x / 2) * 2);
    const ok = (v) => LADDERS.waist.includes(v);
    if (ok(lo) && ok(hi)) rows[w] = lo === hi ? [lo] : [lo, hi];
    else if (ok(lo) || ok(hi)) rows[w] = [ok(lo) ? lo : hi];
  }
  return rows;
};

export function buildSizeMap() {
  const tables = [];
  for (const [category, depts] of Object.entries(LETTER)) {
    for (const [dept, brands] of Object.entries(depts)) {
      for (const [brand, [shift, note]] of Object.entries(brands)) {
        const rows = letterRows(LADDERS[dept], shift);
        if (brand === 'lululemon' && dept === 'women') Object.assign(rows, LULU_WOMEN_NUMERIC);
        tables.push({ brand, category, dept, ladder: dept, note, rows });
      }
    }
  }
  for (const [brand, [offset, note]] of Object.entries(WAIST)) {
    tables.push({ brand, category: 'mens_pants', dept: 'men', ladder: 'waist', note, rows: waistRows(offset) });
  }
  return {
    illustrative: true,
    label: 'Illustrative size comparisons for the demo. Not real brand size charts.',
    ladders: LADDERS,
    brands: BRANDS,
    tables,
    // From FIT_NOTES: product lines that run off true to size.
    productAdjust: FIT_NOTES.filter((f) => f.sizeAdjust).map((f) => ({ match: f.match.source, note: f.note, adjust: f.sizeAdjust })),
  };
}

export function writeSizeMap(dir = join(process.cwd(), 'brands', 'badbirdie', 'synthetic')) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'size-map.json'), JSON.stringify(buildSizeMap(), null, 2));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  writeSizeMap();
  console.log('Wrote brands/badbirdie/synthetic/size-map.json');
}
