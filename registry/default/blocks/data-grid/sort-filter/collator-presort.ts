/** Characters below this code get a collation rank; a text with any other character is not presorted. */
const TABLE_SIZE = 0x370;
const ZERO = 0x30;
const NINE = 0x39;
/** Above this depth the presort gives up, so adversarial input cannot overflow the stack. */
const MAX_DEPTH = 120;

const rankTables = new WeakMap<Intl.Collator, Uint16Array>();

/** Each character's primary rank under `collator` (equal under the collator = equal rank), 0 for an ignorable one. Digits share the rank of "0". */
function rankTableOf(collator: Intl.Collator): Uint16Array {
  const cached = rankTables.get(collator);
  if (cached) return cached;
  const chars: string[] = ["0"];
  for (let code = 0; code < TABLE_SIZE; code++) {
    const char = String.fromCharCode(code);
    if ((code < ZERO || code > NINE) && collator.compare(char, "") !== 0) chars.push(char);
  }
  chars.sort(collator.compare);
  const table = new Uint16Array(TABLE_SIZE);
  let rank = 1;
  chars.forEach((char, i) => {
    if (i > 0 && collator.compare(chars[i - 1] ?? "", char) !== 0) rank++;
    table[char.charCodeAt(0)] = rank;
  });
  for (let code = ZERO + 1; code <= NINE; code++) table[code] = table[ZERO] ?? 0;
  rankTables.set(collator, table);
  return table;
}

/** Every text's key, back to back in `codes`: text `id` owns `codes[start[id]]` up to `codes[start[id + 1]]`. */
type KeyBank = { codes: Uint16Array; start: Uint32Array };

/**
 * Keys whose code order approximates the numeric collator's order of the texts, or `null` when a text
 * holds a character past the rank table. A digit run keys as the digit rank, its length without leading
 * zeros, then its digits, so it orders by value.
 */
function keyBankOf(texts: readonly string[], table: Uint16Array): KeyBank | null {
  let codes = new Uint16Array(64);
  const start = new Uint32Array(texts.length + 1);
  let size = 0;
  const push = (code: number) => {
    if (size === codes.length) {
      const grown = new Uint16Array(size * 2);
      grown.set(codes);
      codes = grown;
    }
    codes[size++] = code;
  };
  const digitRank = table[ZERO] ?? 0;
  for (let id = 0; id < texts.length; id++) {
    start[id] = size;
    const text = texts[id] ?? "";
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i);
      if (code >= ZERO && code <= NINE) {
        let first = i;
        while (text.charCodeAt(first) === ZERO) first++;
        let end = first;
        while (end < text.length && text.charCodeAt(end) >= ZERO && text.charCodeAt(end) <= NINE) end++;
        push(digitRank);
        push(end - first + 1);
        for (let digit = first; digit < end; digit++) push(text.charCodeAt(digit));
        i = end - 1;
        continue;
      }
      if (code >= TABLE_SIZE) return null;
      const rank = table[code] ?? 0;
      if (rank !== 0) push(rank);
    }
  }
  start[texts.length] = size;
  return { codes, start };
}

// Typed-array reads below stay in range by construction; `?? 0` only answers noUncheckedIndexedAccess and never fires.
const codeAt = ({ codes, start }: KeyBank, id: number, char: number): number => {
  const at = (start[id] ?? 0) + char;
  return at < (start[id + 1] ?? 0) ? (codes[at] ?? 0) : -1;
};

function keyLess(bank: KeyBank, a: number, b: number, from: number): boolean {
  for (let char = from; ; char++) {
    const x = codeAt(bank, a, char);
    const y = codeAt(bank, b, char);
    if (x !== y) return x < y;
    if (x === -1) return false;
  }
}

/** Multikey quicksort of `order` (text ids) by key codes from `char` on; `false` when the recursion got too deep. */
function multikeySort(order: Uint32Array, bank: KeyBank, lo: number, hi: number, char: number, depth: number): boolean {
  if (depth > MAX_DEPTH) return false;
  while (hi - lo > 12) {
    const pivot = codeAt(bank, order[(lo + hi) >>> 1] ?? 0, char);
    let lt = lo;
    let gt = hi - 1;
    let i = lo;
    while (i <= gt) {
      const id = order[i] ?? 0;
      const code = codeAt(bank, id, char);
      if (code < pivot) {
        order[i++] = order[lt] ?? 0;
        order[lt++] = id;
      } else if (code > pivot) {
        order[i] = order[gt] ?? 0;
        order[gt--] = id;
      } else i++;
    }
    if (!multikeySort(order, bank, lo, lt, char, depth + 1) || !multikeySort(order, bank, gt + 1, hi, char, depth + 1)) return false;
    if (pivot === -1) return true;
    lo = lt;
    hi = gt + 1;
    char++;
  }
  for (let i = lo + 1; i < hi; i++) {
    const id = order[i] ?? 0;
    let j = i - 1;
    while (j >= lo && keyLess(bank, id, order[j] ?? 0, char)) {
      order[j + 1] = order[j] ?? 0;
      j--;
    }
    order[j + 1] = id;
  }
  return true;
}

/**
 * Ids of `texts` in an order close to the numeric `collator`'s, built without calling it per comparison, or
 * `null` when the texts are out of the presort's reach. The order is a guess: expansions such as "ß" or
 * locale contractions can break it, so the caller must check it with the collator.
 */
export function presortForCollator(texts: readonly string[], collator: Intl.Collator): Uint32Array | null {
  const bank = keyBankOf(texts, rankTableOf(collator));
  if (!bank) return null;
  const order = new Uint32Array(texts.length);
  for (let i = 0; i < order.length; i++) order[i] = i;
  return multikeySort(order, bank, 0, order.length, 0, 0) ? order : null;
}
