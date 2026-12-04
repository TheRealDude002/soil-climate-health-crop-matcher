// Wikimedia Commons photo lookup, shared by the browser and api/photo.js.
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
