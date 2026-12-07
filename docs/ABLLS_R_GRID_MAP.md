# ABLLS-R skills grid: what the importer reads

Structure only. Yoma stores item codes, section letters and names, and scores; never item wording
or protocol text (CLAUDE.md rule 9). The layout is data: `seed/ablls_r_grid.yaml` (marked
unverified until a BCBA confirms it, `docs/QUESTIONS_FOR_BCBA.md` #64).

## The grid

- 25 sections, lettered A to Z without O. Each is one ABLLS-R area in `seed/assessments.yaml`.
- Four groups: basic learner skills (A to P), academic skills (Q to T), self-help skills (U to X),
  motor skills (Y, Z).
- Items are numbered from 1 within their section; the item code is the letter and the number
  (`A1`, `C57`). 544 items in all.
- Each item has 1, 2, or 4 boxes on the paper grid. Its highest score is its box count (unverified),
  and a section's possible points are the sum over its items.
- Totals (`src/lib/ablls/totals.ts`): a section's total is the sum of its scored items; percent of
  possible is rounded half up. A section counts as scored when any of its items has a score.

## Files people keep the grid in

| Kind | How scores are written | Read as |
| --- | --- | --- |
| Excel (`.xlsx`, `.xls`) | Boxes shaded one color per administration, often with a key of dates in those colors; sometimes numbers | Shading mode: the number of shaded boxes of an item, per color. Cumulative: a box counts for its color's administration and every later one (#65). Numbers mode when cells hold numbers |
| CSV | Item code, then a number per administration | Numbers mode, columns in order |
| PDF (text layer) | Printed codes and numbers | Numbers mode; columns found from the numbers' positions |
| Photo | Printed or written codes and numbers | Local OCR (no AI), then as a PDF; uncertain digits and codes are marked for a second look |

Common layout details the reader copes with:

- Header lines with the learner's name, birth date, assessor, and dates. Name, birth date, and ID
  lines are detected and never read or stored; the date key ("Date" column, or label and value
  pairs) gives each administration's date. Assessor initials are never read: the BCBA types them.
- Sections side by side in bands, several per sheet or page, each with its own item column.
- Merged cells (one score place spanning two boxes) and empty stub cells.
- Formulas and macros are never run or read: cell values only (rule 8).

## What the importer never does

- Guess. A cell that is not a whole number in range, a score above the item's highest, a column it
  cannot place, a color not in the key, or (PDF or photo) an item code it could not find, is left
  blank and flagged. The BCBA enters it from the file or ticks "leave blank".
- Store text from the file. The proposal holds codes, numbers, locations ("page 1, line 12",
  "Sheet1!D14", "image, line 8"), confidence, and flags.
- Confirm silently. Each section with scores is ticked as checked against the file, per
  administration, before confirming.
