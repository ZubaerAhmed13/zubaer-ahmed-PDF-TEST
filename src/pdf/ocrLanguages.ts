/** Languages for text recognition. The models come from tesseract-ocr/tessdata_best (Apache-2.0) and are only loaded when they are chosen. */
export const ocrLanguages = {
  eng: 'English', deu: 'German (Deutsch)', ara: 'Arabic (العربية)', ben: 'Bengali (বাংলা)', bul: 'Bulgarian (Български)', cat: 'Catalan (Català)', chi_sim: 'Chinese, simplified (简体中文)', chi_tra: 'Chinese, traditional (繁體中文)', hrv: 'Croatian (Hrvatski)', ces: 'Czech (Čeština)', dan: 'Danish (Dansk)', nld: 'Dutch (Nederlands)', fin: 'Finnish (Suomi)', fra: 'French (Français)', ell: 'Greek (Ελληνικά)', heb: 'Hebrew (עברית)', hin: 'Hindi (हिन्दी)', hun: 'Hungarian (Magyar)', ind: 'Indonesian (Bahasa Indonesia)', ita: 'Italian (Italiano)', jpn: 'Japanese (日本語)', kor: 'Korean (한국어)', nor: 'Norwegian (Norsk)', fas: 'Persian (فارسی)', pol: 'Polish (Polski)', por: 'Portuguese (Português)', ron: 'Romanian (Română)', rus: 'Russian (Русский)', slk: 'Slovak (Slovenčina)', slv: 'Slovenian (Slovenščina)', spa: 'Spanish (Español)', swe: 'Swedish (Svenska)', tam: 'Tamil (தமிழ்)', tha: 'Thai (ไทย)', tur: 'Turkish (Türkçe)', ukr: 'Ukrainian (Українська)', urd: 'Urdu (اردو)', vie: 'Vietnamese (Tiếng Việt)'
} as const;
export type OcrLanguageCode = keyof typeof ocrLanguages;
export const isOcrLanguage = (value: unknown): value is OcrLanguageCode => typeof value === 'string' && Object.hasOwn(ocrLanguages, value);
/** One or two languages, joined as the recognition engine expects them. */
export function languageList(value: string): OcrLanguageCode[] {
  const list = [...new Set(value.split('+').filter(Boolean))];
  if (!list.length || list.length > 3 || !list.every(isOcrLanguage)) throw Error('Choose a supported language for text recognition.');
  return list as OcrLanguageCode[];
}
/** The language of the browser, if it is one of these. */
export function likelyLanguage(locale: string): OcrLanguageCode {
  const known: Record<string, OcrLanguageCode> = { en: 'eng', de: 'deu', ar: 'ara', bn: 'ben', bg: 'bul', ca: 'cat', hr: 'hrv', cs: 'ces', da: 'dan', nl: 'nld', fi: 'fin', fr: 'fra', el: 'ell', he: 'heb', hi: 'hin', hu: 'hun', id: 'ind', it: 'ita', ja: 'jpn', ko: 'kor', nb: 'nor', no: 'nor', fa: 'fas', pl: 'pol', pt: 'por', ro: 'ron', ru: 'rus', sk: 'slk', sl: 'slv', es: 'spa', sv: 'swe', ta: 'tam', th: 'tha', tr: 'tur', uk: 'ukr', ur: 'urd', vi: 'vie' };
  if (/^zh/i.test(locale)) return /hant|tw|hk|mo/i.test(locale) ? 'chi_tra' : 'chi_sim';
  return known[locale.slice(0, 2).toLowerCase()] ?? 'eng';
}
