const NON_ASCII = /[\u0080-\uffff]/;
const LATIN_MARKS = /[\u0300-\u036f]/g;

/** `text` without the marks of the Combining Diacritical Marks block after decomposition, in any script: "José" reads "Jose" and "й" reads "и". "ł", "ø" and "ß" have no such mark and stay. ASCII text returns unchanged. */
export const stripDiacritics = (text: string): string => (NON_ASCII.test(text) ? text.normalize("NFD").replace(LATIN_MARKS, "") : text);

const lowerCase = (text: string): string => text.toLowerCase();
const sameCase = (text: string): string => text;
const lowerCaseNoAccents = (text: string): string => stripDiacritics(text.toLowerCase());

/** The fold a text test compares through: lower case unless `matchCase`, then without accents with `ignoreDiacritics`. */
export const foldOf = ({ matchCase, ignoreDiacritics }: { matchCase?: boolean | undefined; ignoreDiacritics?: boolean | undefined }): ((text: string) => string) =>
  ignoreDiacritics ? (matchCase ? stripDiacritics : lowerCaseNoAccents) : matchCase ? sameCase : lowerCase;
