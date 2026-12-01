// letterhead.js
// The Office of the City Administrator letterhead that heads every file the
// portal exports (PDF, Word, Excel, backups, printouts). One picture, one
// place: assets/images/backup-header.png (1100 × 186 px).

export const LETTERHEAD_URL = new URL('../assets/images/backup-header.png', import.meta.url).href;

// Width ÷ height of the picture, for sizing it in any unit.
export const LETTERHEAD_RATIO = 1100 / 186;

// The same words as text, for places a picture cannot go (README, JSON,
// Excel's printed page header).
export const LETTERHEAD_LINES = [
  'OFFICE OF THE CITY ADMINISTRATOR',
  'City Government of Sto. Tomas, Batangas',
  'Province of Batangas',
  'Landline: (043) 784-8022 loc. 103'
];

let loaded = null;

// { bytes: Uint8Array, dataUrl: 'data:image/png;base64,…' }, fetched once.
export function loadLetterhead() {
  loaded ||= (async () => {
    const response = await fetch(LETTERHEAD_URL);
    if (!response.ok) throw new Error('The letterhead picture could not be loaded.');
    const bytes = new Uint8Array(await response.arrayBuffer());
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return { bytes, dataUrl: `data:image/png;base64,${btoa(binary)}` };
  })().catch((error) => { loaded = null; throw error; });
  return loaded;
}

// Excel's printed page header: the letterhead words, centred, name in bold.
export const EXCEL_PRINT_HEADER = `&C&B${LETTERHEAD_LINES[0]}&B\n${LETTERHEAD_LINES.slice(1).join('\n')}`;
