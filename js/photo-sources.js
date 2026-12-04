// Photo lookups, shared by the browser, api/photo.js and tools/build-photos.mjs.
// Pexels needs a secret key, so only the server and the build script call it.
// Uses the lead image of the Wikipedia article for the crop's scientific name
// (falling back to its English name). pageimages only returns freely licensed files.

const WIKI = 'https://en.wikipedia.org/w/api.php';
const COMMONS = 'https://commons.wikimedia.org/w/api.php';
const NOT_PHOTO = /illustration|drawing|map|diagram|köhler|koehler|botanical|plate|herbarium|\.(svg|gif|tiff?)$/i;

// Wikimedia asks servers to identify themselves; browsers send their own User-Agent.
const HEADERS = typeof window === 'undefined'
  ? { 'User-Agent': 'CropMatch/0.1 (https://soil-climate-health-crop-matcher.vercel.app)' }
  : {};

async function getJson(base, params) {
  const res = await fetch(`${base}?${new URLSearchParams({ format: 'json', formatversion: '2', origin: '*', ...params })}`,
    { headers: HEADERS, signal: AbortSignal.timeout(6000) });
  return res.ok ? res.json() : null;
}

async function leadImage(title) {
  const json = await getJson(WIKI, {
    action: 'query', redirects: '1', prop: 'pageimages', piprop: 'thumbnail|name', pithumbsize: '800', titles: title,
  });
  const page = json?.query?.pages?.[0];
  if (!page?.thumbnail?.source || !page.pageimage || NOT_PHOTO.test(page.pageimage)) return null;
  return { file: page.pageimage, src: page.thumbnail.source };
}

// Lead images are often old botanical drawings; search Commons for a photo instead.
async function commonsSearch(query) {
  const json = await getJson(COMMONS, {
    action: 'query', generator: 'search', gsrnamespace: '6', gsrlimit: '10',
    gsrsearch: `${query} filetype:bitmap`, prop: 'imageinfo', iiprop: 'url', iiurlwidth: '800',
  });
  const pages = (json?.query?.pages || []).sort((a, b) => a.index - b.index);
  const hit = pages.find((p) => p.imageinfo?.[0]?.thumburl && !NOT_PHOTO.test(p.title));
  return hit ? { file: hit.title.replace(/^File:/, ''), src: hit.imageinfo[0].thumburl } : null;
}

export async function wikimediaPhoto(sci, name) {
  const tries = [
    ...[sci, name].filter(Boolean).map((t) => () => leadImage(t)),
    ...[sci, name].filter(Boolean).map((t) => () => commonsSearch(`"${t}" plant`)),
  ];
  for (const attempt of tries) {
    const img = await attempt();
    if (!img) continue;
    // Wikimedia only serves standard thumbnail widths (120, 250, 330, 500, 960, ...).
    const at = (w) => img.src.replace(/\/\d+px-/, `/${w}px-`);
    return {
      hero: at(960),
      src: at(500),
      thumb: at(120),
      alt: name || sci,
      credit: 'Wikimedia Commons',
      link: `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(img.file.replace(/ /g, '_'))}`,
      source: 'wikimedia',
    };
  }
  return null;
}

// Search terms for crops whose plain name finds the wrong thing on Pexels
// (the weed "plantain", the houseplant "rubber plant", sesame-crusted dishes...).
const PEXELS_QUERY = {
  Plantain: 'plantain bunch tree',
  Rubber: 'rubber tree latex tapping',
  Sesame: 'sesame plant',
  Shea: 'shea tree nuts',
  Ginger: 'ginger root harvest',
  Soybean: 'soybean plants field',
  Sorghum: 'sorghum crop field',
};
// Descriptions that mean the photo is food, packaging or decor, not the crop growing.
const PEXELS_REJECT = /\b(dish|served|plate|salmon|meal|recipe|cooked|butter|jars?|bottles?|snow|potted|wall|rubber plant|wild plantain|ornamental|smiling|portrait|posing|dress|model|conveyor)\b/i;

/** Pexels search. Only takes a photo whose description names the crop (Pexels search is loose). */
export async function pexelsPhoto(name, key) {
  if (!key || !name) return null;
  const query = PEXELS_QUERY[name] || `${name} plant`;
  const url = `https://api.pexels.com/v1/search?${new URLSearchParams({ query, per_page: '15', orientation: 'landscape' })}`;
  const res = await fetch(url, { headers: { Authorization: key }, signal: AbortSignal.timeout(6000) });
  if (!res.ok) return null;
  const { photos = [] } = await res.json();
  const want = name.toLowerCase();
  const best = photos.find((p) => {
    const alt = (p.alt || '').toLowerCase();
    return alt.includes(want) && !PEXELS_REJECT.test(alt);
  });
  if (!best) return null;
  return {
    hero: best.src.large,       // ~940 px wide, compressed by Pexels
    src: best.src.medium,       // 350 px tall, for cards
    thumb: best.src.small,      // 130 px tall, for list thumbnails
    alt: best.alt || name,
    credit: `${best.photographer} on Pexels`,
    link: best.url,
    source: 'pexels',
  };
}

/** The name used to search for a crop's photo: "Rice (upland)" -> "Rice". */
export const photoName = (crop) => crop.name.replace(/\s*\(.*\)/, '');
