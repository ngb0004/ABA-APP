/**
 * Writes the fictional session exports in fixtures/sessions/ (the demo's sample files and the
 * import tests' inputs). Every client and staff member is fictional and matches the synthetic seed
 * (seed/synthetic/dataset.ts): Alpha, Bravo and Charlie Testchild; the sample practice's members
 * Riley Sample (RBT) and Avery Sample (BCBA); and one technician who is not a member.
 *
 * The layouts are our own guesses at the kind of columns each system's export has (best-guess
 * profiles, src/lib/imports/session-profiles.ts), not copies of any vendor's report.
 * Dates are written for SESSION_SAMPLE_AS_OF (src/lib/demo.ts); an import moves them to the app's
 * "today". Run: pnpm exec tsx scripts/build-session-import-fixtures.ts
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import * as XLSX from "xlsx";

const dir = path.join(process.cwd(), "fixtures", "sessions");
mkdirSync(dir, { recursive: true });

const csv = (rows: string[][]) =>
  rows
    .map((r) => r.map((c) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(","))
    .join("\r\n") + "\r\n";

// CentralReach-like: the practice's client ID, "Last, First" names, time worked from/to, procedure
// code with a modifier, billed units, status, and a notes column (never imported).
const centralreach = [
  [
    "Client Id",
    "Client",
    "Date of Service",
    "Time Worked From",
    "Time Worked To",
    "Procedure Code",
    "Units",
    "Provider",
    "Provider Credential",
    "Location",
    "Appointment Status",
    "Notes",
  ],
  [
    "SYN-CR-1002",
    "Testchild, Bravo",
    "10/05/2026",
    "3:30 PM",
    "5:30 PM",
    "97153",
    "8",
    "Riley Sample",
    "RBT",
    "Home",
    "Completed",
    "Fictional note: worked on requests",
  ],
  [
    "SYN-CR-1002",
    "Testchild, Bravo",
    "10/06/2026",
    "3:30 PM",
    "5:30 PM",
    "97153",
    "8",
    "Morgan Fictional",
    "RBT",
    "Home",
    "Completed",
    "",
  ],
  [
    "SYN-CR-1002",
    "Testchild, Bravo",
    "10/07/2026",
    "1:00 PM",
    "2:00 PM",
    "97155-HO",
    "4",
    "Avery Sample",
    "BCBA",
    "Home",
    "Completed",
    "",
  ],
  [
    "SYN-CR-1002",
    "Testchild, Bravo",
    "10/08/2026",
    "3:30 PM",
    "5:30 PM",
    "97153",
    "8",
    "Riley Sample",
    "RBT",
    "Home",
    "Cancelled",
    "",
  ],
  [
    "SYN-CR-1002",
    "Testchild, Bravo",
    "10/09/2026",
    "4:00 PM",
    "5:00 PM",
    "97156",
    "4",
    "Avery Sample",
    "BCBA",
    "Telehealth",
    "Converted",
    "",
  ],
  [
    "SYN-CR-1003",
    "Testchild, Charlie",
    "10/05/2026",
    "8:00 AM",
    "10:00 AM",
    "97153",
    "8",
    "Morgan Fictional",
    "RBT",
    "Clinic",
    "Completed",
    "",
  ],
  [
    "SYN-CR-1003",
    "Testchild, Charlie",
    "10/06/2026",
    "8:00 AM",
    "10:00 AM",
    "97153",
    "6",
    "Morgan Fictional",
    "RBT",
    "Clinic",
    "Completed",
    "",
  ],
  [
    "SYN-CR-1003",
    "Testchild, Charlie",
    "10/05/2026",
    "8:00 AM",
    "10:00 AM",
    "97153",
    "8",
    "Morgan Fictional",
    "RBT",
    "Clinic",
    "Completed",
    "",
  ],
  [
    "SYN-CR-1099",
    "Unknownchild, Echo",
    "10/07/2026",
    "9:00 AM",
    "11:00 AM",
    "97153",
    "8",
    "Riley Sample",
    "RBT",
    "Home",
    "Completed",
    "",
  ],
  [
    "SYN-CR-1003",
    "Testchild, Charlie",
    "10/07/2026",
    "9:00 AM",
    "10:00 AM",
    "97158",
    "4",
    "Avery Sample",
    "BCBA",
    "Clinic",
    "Completed",
    "",
  ],
  [
    "SYN-CR-1003",
    "Testchild, Charlie",
    "10/08/2026",
    "8:00 AM",
    "10:00 AM",
    "97153",
    "8",
    "Morgan Fictional",
    "RBT",
    "Clinic",
    "No Show",
    "",
  ],
];
writeFileSync(path.join(dir, "centralreach_sessions.csv"), csv(centralreach));

// Catalyst-like: learner names (first last), session date, start/end, minutes, service, staff.
const catalyst = [
  [
    "Learner",
    "Session Date",
    "Start",
    "End",
    "Duration (min)",
    "Service",
    "Staff",
    "Session Status",
    "Session Notes",
  ],
  [
    "Bravo Testchild",
    "2026-10-12",
    "15:30",
    "17:30",
    "120",
    "97153",
    "Riley Sample",
    "Completed",
    "Fictional note",
  ],
  ["Bravo Testchild", "2026-10-13", "15:30", "17:30", "120", "97153", "Riley Sample", "Completed", ""],
  ["Bravo Testchild", "2026-10-14", "15:30", "17:00", "90", "97153", "Morgan Fictional", "Completed", ""],
  ["Alpha Testchild", "2026-10-13", "13:00", "14:30", "90", "97151", "Avery Sample", "Completed", ""],
  ["Bravo Testchild", "2026-10-15", "15:30", "17:30", "120", "97153", "Riley Sample", "Scheduled", ""],
];
writeFileSync(path.join(dir, "catalyst_sessions.csv"), csv(catalyst));

// Generic workbook: a title line, real date and time cells, minutes, CPT, place-of-service codes.
const day = (s: string) => {
  const [y, m, d] = s.split("-").map(Number);
  return (Date.UTC(y!, m! - 1, d!) - Date.UTC(1899, 11, 30)) / 86_400_000;
};
const time = (h: number, m: number) => (h * 60 + m) / (24 * 60);
const aoa: (string | number)[][] = [
  ["Session report (fictional practice, synthetic data)"],
  [
    "Patient Name",
    "Service Date",
    "Start Time",
    "End Time",
    "Minutes",
    "CPT Code",
    "Staff",
    "Place of Service",
    "Status",
    "Comments",
  ],
  [
    "Charlie Testchild",
    day("2026-10-19"),
    time(8, 0),
    time(10, 0),
    120,
    "97153",
    "Morgan Fictional",
    "11",
    "Completed",
    "Fictional",
  ],
  [
    "Charlie Testchild",
    day("2026-10-20"),
    time(8, 0),
    time(9, 30),
    90,
    "97153",
    "Morgan Fictional",
    "11",
    "Completed",
    "",
  ],
  [
    "Charlie Testchild",
    day("2026-10-21"),
    time(13, 0),
    time(14, 0),
    60,
    "97155",
    "Avery Sample",
    "02",
    "Completed",
    "",
  ],
  [
    "Bravo Testchild",
    day("2026-10-21"),
    time(16, 0),
    time(17, 0),
    60,
    "97156",
    "Avery Sample",
    "12",
    "Completed",
    "",
  ],
];
const ws = XLSX.utils.aoa_to_sheet(aoa);
for (let r = 2; r < aoa.length; r++) {
  ws[XLSX.utils.encode_cell({ r, c: 1 })].z = "yyyy-mm-dd";
  ws[XLSX.utils.encode_cell({ r, c: 2 })].z = "h:mm AM/PM";
  ws[XLSX.utils.encode_cell({ r, c: 3 })].z = "h:mm AM/PM";
}
const wb = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(wb, ws, "Sessions");
// A fixed creation date keeps the file (and its sample hash) the same on every run.
wb.Props = { Title: "Fictional session report", CreatedDate: new Date("2026-10-29T00:00:00Z") };
writeFileSync(
  path.join(dir, "generic_sessions.xlsx"),
  XLSX.write(wb, { type: "buffer", bookType: "xlsx", compression: true }),
);
console.log(`Wrote fixtures/sessions/ (3 files)`);
