// EPG feeds send filler as programme descriptions ("sin descripción.", "Programación Alacantí TV.") and prefix
// some with their genre list ("(Documental,Otros) …"). Shown on indexable pages, both read as broken content.
// Display only: stored descriptions stay raw because category inference reads the genre prefix.
const PLACEHOLDER = /^(?:sin descripci[oó]n|programaci[oó]n \p{Lu}[^.:]{0,40}\bTV)\.?$/iu;
// A genre list has a comma or starts with a genre word: "(Estreno)", "(VOS)", "(25)", "(Des)montando" stay.
const GENRE_PREFIX =
  /^\((?:(?:Cine|Series?|Documental|Pel[ií]culas|Programa|Cortometrajes)\b[\p{L} ]*|\p{Lu}[\p{L} ]*(?:,\s*\p{L}[\p{L} ]*)+)\)\s*/u;

// Some feeds prefix the episode number ("E2413 Pablo Motos…", "T3 E12 …", "3x05 …"): it leaked into meta descriptions.
// Only when a capitalised word follows, so a title-like "E3 2026" or "4x4 extremo" stays.
const EPISODE_PREFIX = /^(?:E\d{1,5}|T\d{1,3}\s?E\d{1,4}|\d{1,2}x\d{1,3})[.:\s-]+(?=\p{Lu})/u;

export function cleanEpgDescription(description: string | undefined | null): string | undefined {
  const text = String(description ?? '').trim().replace(GENRE_PREFIX, '').replace(EPISODE_PREFIX, '');
  return text && !PLACEHOLDER.test(text) ? text : undefined;
}
