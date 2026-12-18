import type { ManualStudentEntry } from "./assignmentApi";

/**
 * Parse a pasted / CSV student list into manual entries.
 *
 * Accepted per line (comma, tab, or semicolon separated):
 *   RegisterNumber,Name
 *   S.No,RegisterNumber,Name        (serial column is dropped)
 *   Name                            (register number left blank)
 *
 * A header row ("RegisterNumber,Name" — e.g. the downloadable CSV
 * template) is skipped instead of becoming a student.
 */
export function parseStudentList(raw: string): ManualStudentEntry[] {
  const entries: ManualStudentEntry[] = [];

  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue;

    const cells = splitCells(line);
    if (cells.length === 0) continue;
    if (isHeaderRow(cells)) continue;

    if (cells.length >= 3 && /^\d{1,3}\.?$/.test(cells[0])) {
      // S.No, RegisterNumber, Name (name may itself contain commas)
      entries.push({
        registerNumber: cells[1],
        name: cells.slice(2).join(", ").trim(),
      });
    } else if (cells.length >= 2) {
      entries.push({
        registerNumber: cells[0],
        name: cells.slice(1).join(", ").trim(),
      });
    } else {
      entries.push({ registerNumber: "", name: cells[0] });
    }
  }

  return entries;
}

function splitCells(line: string): string[] {
  const separator = line.includes("\t")
    ? "\t"
    : line.includes(";") && !line.includes(",")
      ? ";"
      : ",";
  return line
    .split(separator)
    .map((cell) => cell.trim().replace(/^"(.*)"$/, "$1").trim())
    .filter((cell) => cell.length > 0);
}

function isHeaderRow(cells: string[]): boolean {
  const joined = cells.join(" ").toLowerCase();
  const looksLikeHeader =
    /register|roll|reg\.?\s*no/.test(joined) && /name|student/.test(joined);
  // A real register number contains digits; a header cell does not.
  const firstCellHasDigit = /\d/.test(cells[0] ?? "");
  return looksLikeHeader && !firstCellHasDigit;
}

/** CSV template staff can download, fill in Excel, and re-upload. */
export const STUDENT_LIST_CSV_TEMPLATE =
  "RegisterNumber,Name\n953624243001,Student Name One\n953624243002,Student Name Two\n";
