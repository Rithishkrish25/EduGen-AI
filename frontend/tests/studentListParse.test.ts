import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error .ts extension required by Node type-stripping ESM resolution
import { parseStudentList, STUDENT_LIST_CSV_TEMPLATE } from "../lib/studentListParse.ts";

test("parses RegisterNumber,Name lines", () => {
  const rows = parseStudentList("953624243001,Anitha R\n953624243002,Bala Kumar S");
  assert.deepEqual(rows, [
    { registerNumber: "953624243001", name: "Anitha R" },
    { registerNumber: "953624243002", name: "Bala Kumar S" },
  ]);
});

test("skips the CSV template header row", () => {
  const rows = parseStudentList(STUDENT_LIST_CSV_TEMPLATE);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].registerNumber, "953624243001");
});

test("drops a leading serial-number column", () => {
  const rows = parseStudentList("1,953624243001,Anitha R\n2,953624243002,Bala Kumar S");
  assert.deepEqual(rows[1], {
    registerNumber: "953624243002",
    name: "Bala Kumar S",
  });
});

test("accepts tab-separated paste from Excel", () => {
  const rows = parseStudentList("953624243001\tAnitha R");
  assert.deepEqual(rows, [
    { registerNumber: "953624243001", name: "Anitha R" },
  ]);
});

test("name-only lines keep a blank register number", () => {
  const rows = parseStudentList("Anitha R");
  assert.deepEqual(rows, [{ registerNumber: "", name: "Anitha R" }]);
});
