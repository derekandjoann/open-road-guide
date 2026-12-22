// Turns a stored source URL into a readable, honest credit.
// Known sites get their publisher's name; anything else shows its web address.
const PUBLISHERS = {
  'nps.gov': 'National Park Service',
  'fs.usda.gov': 'U.S. Forest Service',
  'fws.gov': 'U.S. Fish and Wildlife Service',
  'blm.gov': 'Bureau of Land Management',
  'usbr.gov': 'Bureau of Reclamation',
  'usgs.gov': 'U.S. Geological Survey',
  'loc.gov': 'Library of Congress',
  'wikipedia.org': 'Wikipedia',
  'hmdb.org': 'Historical Marker Database',
  'theclio.com': 'Clio',
  'sah-archipedia.org': 'SAH Archipedia',
  'atlasobscura.com': 'Atlas Obscura',
  'tshaonline.org': 'Handbook of Texas',
  'atlas.thc.texas.gov': 'Texas Historical Commission',
  'thc.texas.gov': 'Texas Historical Commission',
  'tpwd.texas.gov': 'Texas Parks and Wildlife',
  'wvencyclopedia.org': 'West Virginia Encyclopedia',
  'encyclopediaofalabama.org': 'Encyclopedia of Alabama',
  'georgiaencyclopedia.org': 'New Georgia Encyclopedia',
  'georgiahistory.com': 'Georgia Historical Society',
  'encyclopediaofarkansas.net': 'Encyclopedia of Arkansas',
  'tennesseeencyclopedia.net': 'Tennessee Encyclopedia',
  'scencyclopedia.org': 'South Carolina Encyclopedia',
  'coloradoencyclopedia.org': 'Colorado Encyclopedia',
  'encyclopediavirginia.org': 'Encyclopedia Virginia',
  '64parishes.org': '64 Parishes',
  'mississippiencyclopedia.org': 'Mississippi Encyclopedia',
  'ncpedia.org': 'NCpedia',
  'dncr.nc.gov': 'N.C. Department of Natural and Cultural Resources',
  'okhistory.org': 'Oklahoma Historical Society',
  'kansashistory.gov': 'Kansas Historical Society',
  'history.nebraska.gov': 'History Nebraska',
  'history.sd.gov': 'South Dakota State Historical Society',
  'history.ky.gov': 'Kentucky Historical Society',
  'mississippimarkers.mdah.ms.gov': 'Mississippi Department of Archives and History',
  'dhr.virginia.gov': 'Virginia Department of Historic Resources',
  'ohp.parks.ca.gov': 'California Office of Historic Preservation',
  'shpo.nv.gov': 'Nevada State Historic Preservation Office',
  'nmhistoricpreservation.org': 'New Mexico Historic Preservation Division',
  'collections.lib.utah.edu': 'University of Utah Marriott Library',
  'msbluestrail.org': 'Mississippi Blues Trail',
  'mscountrymusictrail.org': 'Mississippi Country Music Trail',
  'oregontic.com': 'Oregon Travel Information Council',
  'wsdot.wa.gov': 'Washington State Department of Transportation',
  'floridastateparks.org': 'Florida State Parks',
  'mostateparks.com': 'Missouri State Parks',
  'southernute-nsn.gov': 'Southern Ute Indian Tribe',
  'bouldercolorado.gov': 'City of Boulder',
  'fortcollins.gov': 'City of Fort Collins',
  'travelsouthdakota.com': 'Travel South Dakota',
};

export function sourceLabel(url) {
  let host;
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    host = u.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null; // not a web address, so there is nothing to link
  }
  // Try the full host, then each parent domain (home.nps.gov -> nps.gov).
  const parts = host.split('.');
  for (let i = 0; i < parts.length - 1; i++) {
    const name = PUBLISHERS[parts.slice(i).join('.')];
    if (name) return name;
  }
  return host;
}

// [{ url, label }], without repeats. A publisher used twice is numbered.
export function sourceList(urls) {
  const out = [];
  const seen = new Set();
  const used = {};
  for (const url of Array.isArray(urls) ? urls : []) {
    const name = sourceLabel(url);
    if (!name || seen.has(url)) continue;
    seen.add(url);
    used[name] = (used[name] || 0) + 1;
    out.push({ url, label: used[name] > 1 ? `${name} (${used[name]})` : name });
  }
  return out;
}
