// Fastest Bulk IBAN Checksum Validator — Node, no dependencies.
//
// Hot path design (this is a speed race; fastest total CPU among correct
// entries wins):
//   * The whole input is read once as a Buffer and scanned byte by byte.
//     No per-line strings, no split(), no regex, no BigInt, no
//     toUpperCase() anywhere.
//   * VAL[b] classifies a byte in one lookup: 0-9 for digits, 10-35 for
//     letters (both cases), -2 for space, -3 for newline, -1 for
//     everything else (symbols and every non-ASCII byte, which can
//     never be part of a valid IBAN here). One lookup dispatches the
//     whole loop; the common suffix byte takes the first branch.
//   * Mod-97 is a table lookup, not a division: TRANS[rem*36 + v] is the
//     remainder after appending value v (one digit for v<10, two digits
//     for a letter v>=10), and TRANS2 does two values in one lookup
//     when the next byte is also alphanumeric. The rearranged IBAN is
//     suffix-then-prefix, so
//     the scan accumulates the suffix remainder (chars 5..end) while
//     remembering the first four chars as a plain 6-digit number; at end
//     of line, (suffixRem * 27 + prefix) % 97 == 1 decides validity
//     (27 = 10^6 mod 97, and the prefix is always 6 digits when the
//     pattern holds: letter, letter, digit, digit).
//   * Early exit: the moment a line is known INVALID (bad pattern char,
//     or a 35th stripped char) the country code is already decided, so
//     the rest of the line is skipped with Buffer.indexOf (native memchr)
//     instead of a JS loop.
//   * Output is written byte-by-byte into a preallocated Buffer that
//     only grows when short input lines make output larger than input.
//
// I/O contract: if MAKEFUN_INPUT_DIR is set, or /input contains a .in
// file, file mode: read that file, write /output/<same id>.out (or
// MAKEFUN_OUTPUT_DIR). Otherwise stdin -> stdout. Every input line,
// including empty and space-only lines, produces exactly one answer
// line, in order.

import * as fs from 'node:fs';

// VAL: byte -> 0..9 digit, 10..35 letter (A/a=10 .. Z/z=35), -1 other.
const VAL = new Int8Array(256).fill(-1);
for (let d = 0; d < 10; d++) VAL[48 + d] = d;
for (let c = 0; c < 26; c++) {
  VAL[65 + c] = 10 + c;
  VAL[97 + c] = 10 + c;
}

VAL[32] = -2; // space: stripped
VAL[10] = -3; // newline: end of line

// TRANS: (remainder, appended value) -> new remainder mod 97.
const TRANS = new Uint8Array(97 * 36);
for (let r = 0; r < 97; r++) {
  const base = r * 36;
  for (let v = 0; v < 10; v++) TRANS[base + v] = (r * 10 + v) % 97;
  for (let v = 10; v < 36; v++) TRANS[base + v] = (r * 100 + v) % 97;
}

// TRANS2: (remainder, two appended values) -> new remainder mod 97.
const TRANS2 = new Uint8Array(97 * 36 * 36);
for (let r = 0; r < 97; r++) {
  for (let a = 0; a < 36; a++) {
    const mid = TRANS[r * 36 + a];
    const base = (r * 36 + a) * 36;
    for (let b = 0; b < 36; b++) TRANS2[base + b] = TRANS[mid * 36 + b];
  }
}

function solve(buf) {
  const len = buf.length;
  let cap = len + 1024;
  let out = Buffer.allocUnsafe(cap);
  let o = 0;

  // Per-line state.
  let n = 0;      // stripped chars seen so far
  let v0 = -1;    // value of 1st stripped char
  let v1 = -1;    // value of 2nd stripped char
  let prefix = 0; // first 4 chars as a 6-digit number (when pattern holds)
  let rem = 0;    // mod-97 remainder of suffix (chars 5..end)
  let done = false; // a skipped final line was already emitted at EOF

  // Emit the current line's answer. `valid` is decided by the caller for
  // the early-exit path (always false there); pass -1 to compute it.
  // Inlined by hand at both call sites would duplicate ~25 lines; V8
  // inlines this small closure well, and it runs once per line, not
  // once per byte.
  function emit(valid) {
    if (o + 11 > cap) {
      cap = cap * 2 + 1024;
      const bigger = Buffer.allocUnsafe(cap);
      out.copy(bigger, 0, 0, o);
      out = bigger;
    }
    if (v0 >= 10 && v1 >= 10) {
      out[o] = v0 + 55; // value 10..35 -> 'A'..'Z'
      out[o + 1] = v1 + 55;
    } else {
      out[o] = 88; // 'X'
      out[o + 1] = 88;
    }
    out[o + 2] = 32; // ' '
    if (valid) {
      out[o + 3] = 86;  // V
      out[o + 4] = 65;  // A
      out[o + 5] = 76;  // L
      out[o + 6] = 73;  // I
      out[o + 7] = 68;  // D
      out[o + 8] = 10;  // \n
      o += 9;
    } else {
      out[o + 3] = 73;  // I
      out[o + 4] = 78;  // N
      out[o + 5] = 86;  // V
      out[o + 6] = 65;  // A
      out[o + 7] = 76;  // L
      out[o + 8] = 73;  // I
      out[o + 9] = 68;  // D
      out[o + 10] = 10; // \n
      o += 11;
    }
    n = 0;
    v0 = -1;
    v1 = -1;
    prefix = 0;
    rem = 0;
  }

  let i = 0;
  while (i < len) {
    const v = VAL[buf[i++]];
    if (v >= 0 && ((n - 4) >>> 0) < 30) {
      // Hot path: suffix char (positions 5..34). When the next byte is
      // also alphanumeric and the pair still fits the 34-char limit,
      // consume both with one TRANS2 lookup.
      if (n <= 32 && i < len) {
        const v2 = VAL[buf[i]];
        if (v2 >= 0) {
          rem = TRANS2[(rem * 36 + v) * 36 + v2];
          i++;
          n += 2;
          continue;
        }
      }
      rem = TRANS[rem * 36 + v];
      n++;
      continue;
    }
    if (v === -2) continue; // space: stripped
    if (v === -3) { // newline: end of line, decide validity
      emit(n >= 15 && n <= 34 && (rem * 27 + prefix) % 97 === 1);
      continue;
    }
    if (v >= 0 && n < 4) {
      // Prefix positions 1-2 must be letters, 3-4 must be digits.
      if (n === 0) v0 = v;
      else if (n === 1) v1 = v;
      if (n < 2 ? v >= 10 : v < 10) {
        prefix = prefix * (v < 10 ? 10 : 100) + v;
        n++;
        continue;
      }
    }
    // Known INVALID: bad prefix pattern, an invalid byte (symbol or
    // non-ASCII), or a 35th stripped char. The country code is already
    // decided (XX unless both first stripped chars were letters), so
    // skip the rest of the line with native memchr.
    emit(false);
    const nl = buf.indexOf(10, i);
    if (nl === -1) { done = true; break; }
    i = nl + 1;
  }
  // Final line without a trailing newline (spec promises one, but
  // stdin use may not). Empty input produces no output at all.
  if (!done && len > 0 && buf[len - 1] !== 10) {
    emit(n >= 15 && n <= 34 && (rem * 27 + prefix) % 97 === 1);
  }
  return out.subarray(0, o);
}

// --- I/O: file mode when an input directory is provided, else stdio. ---
const inDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
let inFile = null;
try {
  const names = fs.readdirSync(inDir);
  for (let k = 0; k < names.length; k++) {
    if (names[k].endsWith('.in')) { inFile = names[k]; break; }
  }
} catch {
  inFile = null; // no input directory: stdin mode
}

if (inFile !== null) {
  const result = solve(fs.readFileSync(inDir + '/' + inFile));
  const outPath = outDir + '/' + inFile.slice(0, -3) + '.out';
  try {
    fs.writeFileSync(outPath, result);
  } catch {
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(outPath, result);
  }
} else {
  fs.writeSync(1, solve(fs.readFileSync(0)));
}
