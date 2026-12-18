import { test } from "node:test";
import assert from "node:assert/strict";
import {
  isPlaceholderCourseOutcomeDescription,
  isPlaceholderSubjectCode,
  isPlaceholderSubjectTitle,
  parseSyllabusText,
} from "../src/utils/syllabusParser";
import { extractTextFromBuffer } from "../src/services/textExtraction.service";

/**
 * Realistic Anna University-style syllabus: header code/title, L T P C
 * table, CO1-CO5 in mixed formats, five units in mixed heading styles,
 * a repeated page header, and trailing textbook section.
 */
const DBMS_SYLLABUS = `
ANNA UNIVERSITY
CS25C13 DATABASE MANAGEMENT SYSTEMS
L T P C
3 0 0 3

COURSE OBJECTIVES
To understand the fundamentals of database systems.

COURSE OUTCOMES
On completion of this course, students will be able to:
CO1: Explain the fundamentals of database systems and data models.
CO 2 - Design entity-relationship models for real world applications.
| CO3 | Apply SQL queries for data definition and manipulation | L3 |
C04. Analyse normalisation techniques to remove redundancy in
database design.
CO5: Evaluate transaction processing and concurrency control methods.

UNIT-1 INTRODUCTION TO DBMS 9
Database System Applications, Purpose of Database Systems, Data Models
CS25C13 DATABASE MANAGEMENT SYSTEMS
Unit I: Relational Model
Relational Algebra, SQL Basics, Relational Calculus

UNIT 2 – ENTITY RELATIONSHIP MODEL (CO2)
ER Diagrams, Keys, Constraints, Weak Entity Sets

Unit 3: SQL AND NORMALISATION
DDL, DML, Functional Dependencies, Normal Forms

MODULE IV - TRANSACTION MANAGEMENT (9)
ACID Properties, Schedules, Locking Protocols

UNIT V
INDEXING AND QUERY PROCESSING
B+ Trees, Hashing, Query Optimisation

TEXT BOOKS
1. Database System Concepts, Silberschatz, Korth and Sudarshan
REFERENCES
1. Fundamentals of Database Systems, Elmasri and Navathe
`;

test("syllabus parser extracts course code, title and CO1-CO5", () => {
  const parsed = parseSyllabusText(DBMS_SYLLABUS);
  assert.equal(parsed.courseCode, "CS25C13");
  assert.equal(parsed.courseTitle, "DATABASE MANAGEMENT SYSTEMS");
  assert.deepEqual(
    parsed.courseOutcomes.map((co) => co.coCode),
    ["CO1", "CO2", "CO3", "CO4", "CO5"]
  );
  assert.match(parsed.courseOutcomes[0].description, /fundamentals of database/i);
  assert.match(parsed.courseOutcomes[1].description, /entity-relationship/i);
  assert.match(parsed.courseOutcomes[2].description, /SQL queries/i);
  // Wrapped CO4 continuation line is joined, not lost.
  assert.match(parsed.courseOutcomes[3].description, /redundancy in database design/i);
  assert.match(parsed.courseOutcomes[4].description, /concurrency control/i);
  for (const co of parsed.courseOutcomes) {
    assert.doesNotMatch(co.description, /UNIT|TEXT BOOKS/i);
  }
});

test("syllabus parser handles UNIT-1 / Unit I: / UNIT 2 – title variants", () => {
  const parsed = parseSyllabusText(DBMS_SYLLABUS);
  assert.equal(parsed.units.length, 5);
  assert.deepEqual(parsed.units.map((u) => u.unitNumber), [1, 2, 3, 4, 5]);
  assert.match(parsed.units[0].title, /INTRODUCTION TO DBMS|Relational Model/i);
  assert.match(parsed.units[1].title, /ENTITY RELATIONSHIP/i);
  assert.match(parsed.units[4].title, /INDEXING/i);
  for (const unit of parsed.units) {
    assert.ok(unit.topics.length >= 2, `unit ${unit.unitNumber} topics`);
  }
  const allTopics = parsed.units.flatMap((u) => u.topics.map((t) => t.name)).join(" | ");
  // Repeated page header, CO lines and textbooks are not topics.
  assert.doesNotMatch(allTopics, /CS25C13|Silberschatz|Elmasri|Explain the fundamentals/);
  assert.match(allTopics, /B\+ Trees|Hashing/);
});

test("duplicate unit listing merges instead of wiping topics", () => {
  const parsed = parseSyllabusText(DBMS_SYLLABUS);
  const unit1 = parsed.units[0];
  const names = unit1.topics.map((t) => t.name).join(" | ");
  // Both the UNIT-1 block and the repeated "Unit I:" block survive.
  assert.match(names, /Database System Applications/);
  assert.match(names, /Relational Algebra|SQL Basics/);
});

test("numbered unit headings without the word UNIT are detected", () => {
  const parsed = parseSyllabusText(`
CS25C13 DATABASE MANAGEMENT SYSTEMS
L T P C
3 0 0 3
COURSE OUTCOMES
CO1: Explain database fundamentals clearly.
SYLLABUS
1. INTRODUCTION TO DBMS
Data Models, Database Architecture, Schema and Instances
2. RELATIONAL MODEL AND SQL
Relational Algebra, SQL Queries, Joins and Views
3. NORMALISATION AND DESIGN
Functional Dependencies, Normal Forms, Decomposition
4. TRANSACTIONS AND CONCURRENCY
ACID Properties, Locking Protocols, Deadlocks
5. INDEXING AND STORAGE
B+ Trees, Hashing Techniques, File Organisation
TEXT BOOKS
1. Database System Concepts, Silberschatz
`);
  assert.equal(parsed.units.length, 5);
  assert.deepEqual(parsed.units.map((u) => u.unitNumber), [1, 2, 3, 4, 5]);
  assert.match(parsed.units[0].title, /INTRODUCTION TO DBMS/);
  assert.equal(parsed.courseCode, "CS25C13");
  assert.equal(parsed.courseOutcomes.length, 1);
  // The numbered textbook entry did not become a sixth unit, and the
  // CO description did not swallow the syllabus body.
  assert.doesNotMatch(parsed.courseOutcomes[0].description, /INTRODUCTION TO DBMS/);
});

test("COs interleaved between units are captured, not topics", () => {
  const parsed = parseSyllabusText(`
AD3501 - DEEP LEARNING
UNIT I - DEEP NETWORKS BASICS (CO1)
Linear Algebra, Probability Distributions, Gradient-based Optimization
CO1: Explain deep network basics and optimization concepts.
UNIT II - CONVOLUTIONAL NEURAL NETWORKS (CO2)
Convolution Operation, Pooling, CNN Architectures
CO2: Design convolutional neural networks for image tasks.
`);
  assert.equal(parsed.courseCode, "AD3501");
  assert.equal(parsed.courseTitle, "DEEP LEARNING");
  assert.deepEqual(parsed.courseOutcomes.map((co) => co.coCode), ["CO1", "CO2"]);
  assert.equal(parsed.units.length, 2);
  const topics = parsed.units.flatMap((u) => u.topics.map((t) => t.name)).join(" | ");
  assert.doesNotMatch(topics, /Explain deep network|Design convolutional/);
});

test("labelled course code/title header is detected", () => {
  const parsed = parseSyllabusText(`
Course Code: CS25C13
Course Title: Database Management Systems
UNIT I INTRODUCTION
Data Models, Database Architecture, Schemas
UNIT II RELATIONAL MODEL
Relational Algebra, SQL, Joins
UNIT III NORMALISATION
Functional Dependencies, Normal Forms, Decomposition
`);
  assert.equal(parsed.courseCode, "CS25C13");
  assert.equal(parsed.courseTitle, "Database Management Systems");
  assert.equal(parsed.units.length, 3);
});

test("placeholder checks protect staff-written titles and COs", () => {
  assert.equal(isPlaceholderSubjectTitle("", "CS25C13"), true);
  assert.equal(isPlaceholderSubjectTitle("CS25C13", "CS25C13"), true);
  assert.equal(isPlaceholderSubjectTitle("Untitled", "CS25C13"), true);
  assert.equal(isPlaceholderSubjectTitle("DATABASE MANAGEMENT SYSTEMS", "CS25C13"), false);
  assert.equal(isPlaceholderSubjectTitle("DBMS", "CS25C13"), false);

  assert.equal(isPlaceholderSubjectCode("TEMP1"), true);
  assert.equal(isPlaceholderSubjectCode("CS25C13"), false);

  assert.equal(isPlaceholderCourseOutcomeDescription("", "CO1"), true);
  assert.equal(isPlaceholderCourseOutcomeDescription("Course Outcome 1", "CO1"), true);
  assert.equal(
    isPlaceholderCourseOutcomeDescription("Explain database fundamentals.", "CO1"),
    false
  );
});

test("PDF syllabus with CO table round-trips through extraction + parser", async () => {
  const PDFDocument = (await import("pdfkit")).default;
  const buffer = await new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({ compress: false });
    const parts: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => parts.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(parts)));
    doc.on("error", reject);
    for (const line of DBMS_SYLLABUS.split("\n")) {
      if (line.trim()) doc.fontSize(11).text(line.trim());
    }
    doc.end();
  });
  const result = await extractTextFromBuffer(buffer, "CS25C13-syllabus.pdf");
  const parsed = parseSyllabusText(result.segments.map((s) => s.text).join("\n"));
  assert.equal(parsed.units.length, 5, JSON.stringify(parsed.units.map((u) => u.title)));
  assert.equal(parsed.courseCode, "CS25C13");
  assert.match(parsed.courseTitle ?? "", /DATABASE MANAGEMENT SYSTEMS/i);
  assert.deepEqual(
    parsed.courseOutcomes.map((co) => co.coCode),
    ["CO1", "CO2", "CO3", "CO4", "CO5"]
  );
});

test("unit heading CO tag is captured; numbered units after objectives work", () => {
  const tagged = parseSyllabusText(DBMS_SYLLABUS);
  assert.equal(tagged.units[1].courseOutcome, "CO2");

  const parsed = parseSyllabusText(`
CS25C13 DATABASE MANAGEMENT SYSTEMS
COURSE OBJECTIVES
1. To understand the fundamentals of database systems.
2. To learn SQL and transaction management concepts.
COURSE OUTCOMES
CO1: Explain database fundamentals clearly.
1. INTRODUCTION TO DBMS
Data Models, Database Architecture, Schemas
2. RELATIONAL MODEL AND SQL
Relational Algebra, SQL Queries, Joins
3. NORMALISATION AND DESIGN
Functional Dependencies, Normal Forms, Decomposition
`);
  assert.equal(parsed.units.length, 3);
  assert.match(parsed.units[0].title, /INTRODUCTION TO DBMS/);
});
