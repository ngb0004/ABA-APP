# Importing sessions from other systems

Practices record sessions in different systems: CentralReach, Catalyst, Rethink, Motivity, Theralytics, and
others. Yoma reads a **session export file** (CSV or Excel) from any of them, so delivered units, utilization,
and plan figures come from what was actually recorded. Direct connections to those systems (APIs) are a later
step; for now, you download a file and upload it.

v1.0 holds fictional data only. Import de-identified or fictional files, and only for clients that already
exist in Yoma. An import never creates a client.

## Where to start

- **One client:** client → Records → Sessions → *Import sessions from a file*. Only that client's rows are
  imported, even if the file covers more clients. A file with no client column is fine here.
- **The whole practice:** Clients → *Import sessions*. One file covering many clients.

Both are open to the BCBA and the auth coordinator.

## What to download from each system

Every system has a report or export of **completed sessions** (often called appointments, timesheets, service
logs, or billing entries). Exact report names and columns depend on the system, its version, and how the
practice set it up, so the descriptions below are general on purpose.

| System | What to look for |
| --- | --- |
| CentralReach | A scheduling or billing report of appointments/timesheets for a date range, exported to CSV or Excel. |
| Catalyst | A session or service report for a date range, exported to CSV or Excel. |
| Rethink | An appointments or billing report for a date range, exported to CSV or Excel. |
| Motivity | A sessions report for a date range, exported to CSV. |
| Theralytics | A sessions, timesheet, or billing report for a date range, exported to CSV or Excel. |
| Anything else | Any report with one row per session and a header row. |

The export should include, per session: the client (name and/or the practice's own client ID or MRN), the date
of service, the start time, the end time or the duration (or the billed units), the service (CPT) code, and
ideally the staff member, their credential, the place of service, and the appointment status.

Choose one calendar month or a few weeks at a time (5,000 rows and 5 MB at most per file).

**Leave out what is not needed** if the report lets you: notes, birth dates, insurance IDs, diagnoses,
addresses. Yoma never imports notes or those columns even when they are in the file, but a smaller file is
a safer file.

### Before relying on a system's layout: check a de-identified sample

Yoma's profiles for each system are **best guesses** at the column names. They are not taken from any
vendor's documentation, and practices often rename or add columns. Before the first real use with a system:

1. Export a short date range.
2. Replace names and IDs with fictional ones (or use a test client) so the file holds no real PHI.
3. Import it and check the column-mapping step: every field should point at the right column. Correct
   anything that is wrong; Yoma saves the corrected mapping for your practice and that system and uses it
   next time.
4. Tell the Yoma team the real column names so the profile can be improved.

## The steps

1. **Choose the file.** Yoma reads `.csv`, `.xlsx`, `.xlsm`, and `.xls`. Workbooks are read as data: macros are
   never run, formulas are not recalculated (the saved value is read), and a cell that looks like a formula in
   a CSV is plain text. The file itself is never stored; only its fingerprint (SHA-256), a neutral name such as
   "Session export (.csv), uploaded 2026-12-07", the mapping, and the counts.
2. **Columns.** Yoma guesses which system the export came from and which column holds each field. You confirm
   or change every one. Columns that are never imported (notes, birth dates, insurance IDs) are listed.
3. **Clients and staff.**
   - Clients are matched by the practice's own client ID/MRN when the file has one and you have confirmed it
     before; otherwise by name ("Testchild, Bravo" and "Bravo Testchild" are the same). Every match is shown
     for you to confirm. A name with no client stays unmatched and its rows are listed, never imported.
   - Staff: sessions record a role (BCBA, BCaBA, RBT) and a short staff code such as RBT-A, never a name. A
     staff member whose name matches a team member is suggested with that role. Use the staff codes you already
     use in Yoma so supervision is counted per technician. Your choices are remembered for next time.
4. **Check the rows.** Each row gets a status:
   - **Ready**: imported.
   - **Check** (warning): for example, the billed units do not match the minutes. Not imported unless you tick
     it.
   - **Duplicate**: the same client, date, start time, and code is already recorded (or appears earlier in the
     file). Skipped unless you tick it.
   - **Skipped**: a status other than completed or converted (cancelled, no-show, scheduled), or another
     client's row on a one-client import.
   - **No client match**: listed, never imported.
   - **Problem**: for example, no authorization covers the date and code, an unreadable date, a future date, or a
     role the code does not allow. Never imported.
5. **Import.** All chosen rows are created in one step, or none. Each session remembers the import and the row
   of the file it came from, so every number in a plan traces back to the file.

### Units and minutes

All the adaptive behavior CPT codes Yoma records are 15-minute codes. When the file has billed units, Yoma uses
them. When it has only times or a duration, Yoma counts units the CPT way: one unit per full 15 minutes, plus
one more when 8 minutes or more remain (under 8 minutes is no unit). When the file has both and they disagree,
the row is marked Check. Payors can count units differently (see `docs/QUESTIONS_FOR_BCBA.md`).

## Undo

An import can be undone as a whole, right after importing (*Undo this import*) or later from *Recent imports*
on either import page (*Undo*). Sessions it created are removed unless they were changed after the import or their client is inactive
(those are kept and counted). The import stays in the history, marked undone, and both the import and the undo
are in the audit log.

## For developers

- Profiles (data, not code paths): `src/lib/imports/session-profiles.ts`
- Reading files and the limits: `src/lib/imports/session-file.ts`
- Dates, times, units: `src/lib/imports/session-units.ts`; row checks and matching: `src/lib/imports/session-rows.ts`
- Service (preview, commit, undo): `src/lib/services/session-imports.ts`
- Tables `session_import`, `session_import_mapping`, `client_source_id` (row-level security on each):
  `prisma/migrations/20261209090000_session_imports`
- Fictional sample exports: `fixtures/sessions/` (regenerate with
  `pnpm exec tsx scripts/build-session-import-fixtures.ts`). Their dates move to the app's "today" on import so
  they land inside the seeded authorizations; real files are never moved.
