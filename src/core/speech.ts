/**
 * Splits a doctor's line so the first sentence can be voiced and played while the rest is still being voiced.
 * At most two parts; a short first sentence ("Yes.") is kept with the next one so the voice doesn't sound clipped.
 */
export function splitForSpeech(text: string): string[] {
  const t = text.trim().replace(/\s+/g, " ");
  if (!t) return [];
  // Sentence ends: . ! ? followed by a space and a capital/quote/digit. Avoid splitting "Dr. Rao" or "2.5%".
  // Hindi and other Indian scripts have no capitals; the danda (।) also ends a sentence.
  const re = /(?<!\b(?:Dr|Mr|Mrs|Ms|Prof|St|vs|No|approx))(?:[.!?]["”’)]?|[।॥])\s+(?=["“‘(]?(?:[A-Z0-9]|[^\x00-\x7F]))/gu;
  let m: RegExpExecArray | null;
  while ((m = re.exec(t))) {
    const cut = m.index + m[0].trimEnd().length;
    const first = t.slice(0, cut).trim();
    const rest = t.slice(cut).trim();
    if (first.split(" ").length >= 3 && rest.split(" ").length >= 2 && first.length >= 12) return [first, rest];
  }
  return [t];
}
