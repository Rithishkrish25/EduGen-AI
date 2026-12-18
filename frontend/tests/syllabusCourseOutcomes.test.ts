import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error .ts extension required by Node type-stripping ESM resolution
import { detectSyllabusFromText } from "../lib/syllabus.ts";

const DBMS_SYLLABUS = `CS25C13 DATABASE MANAGEMENT SYSTEMS
L T P C
3 0 0 3
COURSE OUTCOMES
CO1: Explain the fundamentals of database systems and data models.
CO2: Design entity-relationship models for real world applications.
CO3: Apply SQL queries for data definition and manipulation.
CO4: Analyse normalisation techniques to remove redundancy.
CO5: Evaluate transaction processing and concurrency control.
UNIT I - INTRODUCTION TO DBMS (CO1)
Data Models, Database Architecture, Schemas
UNIT II - RELATIONAL MODEL (CO2)
Relational Algebra, SQL, Joins
`;

test("TXT syllabus preview detects course code, title and CO1-CO5", () => {
  const detection = detectSyllabusFromText(DBMS_SYLLABUS);
  assert.equal(detection.status, "detected");
  assert.equal(detection.courseCode, "CS25C13");
  assert.equal(detection.courseTitle, "DATABASE MANAGEMENT SYSTEMS");
  assert.equal(detection.detectedCourseOutcomeCount, 5);
  assert.deepEqual(
    detection.courseOutcomes?.map((co) => co.coCode),
    ["CO1", "CO2", "CO3", "CO4", "CO5"]
  );
  assert.match(detection.message, /CS25C13/);
  assert.match(detection.message, /CO1, CO2, CO3, CO4, CO5/);
});
