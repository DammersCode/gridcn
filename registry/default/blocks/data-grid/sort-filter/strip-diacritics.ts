const NON_ASCII = /[\u0080-\uffff]/;
const COMBINING_DIACRITICAL_MARKS = /[\u0300-\u036f]/g;

/** `text` without the marks U+0300 to U+036F after Unicode decomposition: "José" reads "Jose" and "й" reads "и". Other marks, such as Hebrew points and kana voicing marks, stay, and so do "ł", "ø" and "ß". ASCII text returns unchanged. */
export const stripDiacritics = (text: string): string => (NON_ASCII.test(text) ? text.normalize("NFD").replace(COMBINING_DIACRITICAL_MARKS, "") : text);

const lowerCase = (text: string): string => text.toLowerCase();
const sameCase = (text: string): string => text;
const lowerCaseNoAccents = (text: string): string => stripDiacritics(text.toLowerCase());

/** The fold a text test compares through: lower case unless `matchCase`, then without the marks U+0300 to U+036F with `ignoreDiacritics`. */
export const foldOf = ({ matchCase, ignoreDiacritics }: { matchCase?: boolean | undefined; ignoreDiacritics?: boolean | undefined }): ((text: string) => string) =>
  ignoreDiacritics ? (matchCase ? stripDiacritics : lowerCaseNoAccents) : matchCase ? sameCase : lowerCase;
