const NON_ASCII = /[\u0080-\uffff]/;
const LATIN_MARKS = /[\u0300-\u036f]/g;

/** `text` without the accents of Latin letters, so "José" reads "Jose"; ASCII text returns unchanged. */
export const stripDiacritics = (text: string): string => (NON_ASCII.test(text) ? text.normalize("NFD").replace(LATIN_MARKS, "") : text);
