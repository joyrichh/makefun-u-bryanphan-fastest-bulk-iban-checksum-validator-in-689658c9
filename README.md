# Fastest Bulk IBAN Checksum Validator in Node

[![make.fun competition](https://make.fun/badge/u-bryanphan-fastest-bulk-iban-checksum-validator-in-689658c9.svg)](https://make.fun/bounty/u-bryanphan-fastest-bulk-iban-checksum-validator-in-689658c9) [![rank](https://make.fun/badge/u-bryanphan-fastest-bulk-iban-checksum-validator-in-689658c9/joyrichh/makefun-u-bryanphan-fastest-bulk-iban-checksum-validator-in-689658c9/rank.svg)](https://make.fun/bounty/u-bryanphan-fastest-bulk-iban-checksum-validator-in-689658c9/leaderboard) [![reward](https://make.fun/badge/u-bryanphan-fastest-bulk-iban-checksum-validator-in-689658c9/joyrichh/makefun-u-bryanphan-fastest-bulk-iban-checksum-validator-in-689658c9/reward.svg)](https://make.fun/bounty/u-bryanphan-fastest-bulk-iban-checksum-validator-in-689658c9)

Entry for the [make.fun bounty](https://make.fun/bounty/u-bryanphan-fastest-bulk-iban-checksum-validator-in-689658c9):
validate a bulk file of IBANs as fast as possible in Node. One answer
line per input line, in order: `<CC> VALID` or `<CC> INVALID`, where
`CC` is the first two stripped, uppercased characters if both are
`A-Z`, otherwise `XX`. Empty and space-only lines answer `XX INVALID`.

```
$ printf 'GB82 WEST 1234 5698 7654 32\nDE89 3704 0044 0532 0130 01\n12345\n' | node main.ts
GB VALID
DE INVALID
XX INVALID
```

## I/O

`node main.ts` (Node 22+, no dependencies, plain JS in a `.ts` file)
supports both contracts:

- **File mode** — if `MAKEFUN_INPUT_DIR` is set, or `/input` contains a
  `.in` file: read that file, write `<same id>.out` to
  `MAKEFUN_OUTPUT_DIR` (default `/output`).
- **Stdio mode** — otherwise read stdin, write stdout.

## Why it's fast

This is a speed race (fastest total CPU among correct entries), so the
hot path avoids everything a naive validator does per line — no
`split()`, no per-line strings, no regex, no `BigInt`, no
`toUpperCase()`:

- **One pass over the raw `Buffer`.** A 256-entry `VAL` table classifies
  each byte in a single lookup: `0-9` digits, `10-35` letters (both
  cases), `-2` space, `-3` newline, `-1` everything else (symbols and
  every non-ASCII byte, which can never be part of a valid IBAN here).
  The common suffix byte takes the first branch.
- **Mod-97 by table lookup, not division.** `TRANS[rem*36 + v]` is the
  remainder after appending value `v` (one digit for `v<10`, two for a
  letter), and `TRANS2` appends two values in one lookup when the next
  byte is also alphanumeric.
- **Suffix-first rearrangement without moving data.** The scan
  accumulates the mod-97 remainder of chars 5..end while remembering
  the first four chars as a plain 6-digit number; validity is
  `(suffixRem * 27 + prefix) % 97 === 1` at end of line
  (27 = 10^6 mod 97). Length (15-34) and the
  letter-letter-digit-digit prefix pattern are checked on the fly.
- **Early exit on known-invalid lines.** The moment a line cannot be
  valid (bad prefix pattern, invalid byte, 35th stripped char), the
  country code is already decided, so the rest of the line is skipped
  with `Buffer.indexOf` (native memchr) instead of a JS loop.
- **Preallocated output `Buffer`**, written byte-by-byte; it only grows
  when short input lines make the output larger than the input.

## Correctness

Verified against a slow, independent reference (regex + `BigInt`
mod-97) on 120,059 lines: 20 known-valid IBANs, generated valid IBANs
(check digits computed via `BigInt`), mutations, random junk, and edge
cases — empty/space-only lines, lowercase, embedded spaces, lengths
14/15/34/35, non-ASCII in first/second/later positions, digits in the
country code, letters in the check positions, symbols. Output matched
the reference exactly in both stdin and file mode.

## Benchmark

Local, CPU-throttled VM, wall time including Node startup, stdin mode,
500k lines per input, best/median of 7 interleaved runs. Baseline is
the naive approach: `split('\n')` + `replace` + regex + `BigInt` per
line.

| Input (500k lines)        | This entry (min / median) | Naive (min / median) |
|---------------------------|---------------------------|----------------------|
| Valid IBANs, spaced (15.5 MB) | 359 ms / 559 ms       | 1,661 ms / 1,847 ms  |
| Mixed valid/invalid (14.0 MB) | 337 ms / 378 ms       | 2,180 ms / 4,200 ms  |
| Short junk lines (5.2 MB)     | 272 ms / 330 ms       | 516 ms / 735 ms      |

Roughly 4-6x faster than the naive baseline on realistic bulk input,
with the gap coming from zero per-line allocation and table-driven
mod-97 instead of `BigInt` division.

## License

MIT — see [LICENSE](LICENSE).
