import { test } from "node:test";
import assert from "node:assert/strict";
import {
  extractEmbeddedImages,
  normalizeRegisterToken,
  parseStudentRows,
  PositionedTextItem,
} from "../src/utils/studentListPdf";

function item(
  str: string,
  x: number,
  y: number,
  page = 0,
  width = 60,
  height = 12
): PositionedTextItem {
  return { str, x, y, page, width, height };
}

test("text-PDF layout: serial-anchored rows with header", () => {
  const items = [
    item("S.No", 80, 90),
    item("Register", 140, 90),
    item("Number", 185, 90),
    item("Name", 300, 90),
    item("1", 80, 120),
    item("953624243001", 140, 120, 0, 90),
    item("Anitha", 300, 120),
    item("R", 350, 120, 0, 10),
    item("2", 80, 144),
    item("953624243002", 140, 144, 0, 90),
    item("Bala", 300, 144),
    item("Kumar", 340, 144),
    item("S", 390, 144, 0, 10),
  ];
  const result = parseStudentRows(items);
  assert.equal(result.students.length, 2);
  assert.deepEqual(result.students[0], {
    registerNumber: "953624243001",
    name: "Anitha R",
  });
  assert.deepEqual(result.students[1], {
    registerNumber: "953624243002",
    name: "Bala Kumar S",
  });
});

test("OCR layout: register-anchored rows survive garbled serials", () => {
  // Pixel coordinates like a 200-dpi scan: serial column x~370,
  // 12-digit register column x~525, name column x~800, pitch ~46px.
  const ocr = (
    str: string,
    x: number,
    y: number,
    page = 0,
    width = 90
  ): PositionedTextItem => ({ str, x, y, page, width, height: 28 });

  const items = [
    ocr("Value", 138, 567),
    ocr("Added", 238, 567),
    ocr("Course", 351, 567),
    ocr("2026-2027", 733, 441, 0, 130), // academic year header, not a register
    ocr("1.", 369, 729, 0, 30),
    ocr("953624243001", 524, 729, 0, 220),
    ocr("ANITHA", 799, 729, 0, 110),
    ocr("R", 920, 729, 0, 25),
    ocr("2A", 365, 776, 0, 35), // garbled serial
    ocr("953624243002", 524, 776, 0, 220),
    ocr("BALA", 799, 776, 0, 80),
    ocr("KUMAR", 890, 776, 0, 95),
    ocr("S", 995, 776, 0, 25),
    ocr("3%", 372, 822, 0, 35), // garbled serial
    ocr("953624243003", 524, 822, 0, 220),
    ocr("[CHARAN", 800, 822, 0, 120),
    ocr("V", 935, 822, 0, 25),
    // page 2 continues the table at a slightly different x offset
    ocr("4.", 394, 229, 1, 30),
    ocr("953624243004", 550, 229, 1, 220),
    ocr("DIVYA", 825, 229, 1, 95),
    ocr("M", 935, 229, 1, 28),
  ];
  const result = parseStudentRows(items, { preferRegister: true });
  assert.equal(result.strategy, "register");
  assert.equal(result.students.length, 4);
  assert.deepEqual(
    result.students.map((s) => s.registerNumber),
    ["953624243001", "953624243002", "953624243003", "953624243004"]
  );
  assert.equal(result.students[2].name, "CHARAN V");
  assert.equal(result.students[3].name, "DIVYA M");
});

test("normalizeRegisterToken rejects headers and fixes OCR digit confusions", () => {
  assert.equal(normalizeRegisterToken("2026-2027"), null);
  assert.equal(normalizeRegisterToken("12-05-2006"), null);
  assert.equal(normalizeRegisterToken("Register"), null);
  assert.equal(normalizeRegisterToken("953624243001"), "953624243001");
  assert.equal(normalizeRegisterToken("9536242430O1"), "953624243001");
  assert.equal(normalizeRegisterToken("21CS001"), "21CS001");
});

test("extractEmbeddedImages finds HP-Scan style CR-terminated JPEG streams", () => {
  const jpeg = Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
    Buffer.alloc(6000, 0x41),
    Buffer.from([0xff, 0xd9]),
  ]);
  const pdf = Buffer.concat([
    Buffer.from(
      "%PDF-1.7\r1 0 obj\r<< /Subtype /Image /Filter [ /DCTDecode ] >> stream\r",
      "latin1"
    ),
    jpeg,
    Buffer.from("endstream\rendobj\r", "latin1"),
    // small logo stream is skipped
    Buffer.from("2 0 obj\r<< >> stream\n", "latin1"),
    Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9]),
    Buffer.from("\nendstream\r", "latin1"),
  ]);
  const images = extractEmbeddedImages(pdf);
  assert.equal(images.length, 1);
  assert.equal(images[0].length, jpeg.length);
  assert.equal(images[0][0], 0xff);
  assert.equal(images[0][1], 0xd8);
});

test("empty items parse to no students", () => {
  const result = parseStudentRows([]);
  assert.equal(result.students.length, 0);
  assert.equal(result.strategy, "none");
});
