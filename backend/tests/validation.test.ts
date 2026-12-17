import { test } from "node:test";
import assert from "node:assert/strict";
import {
  isNonEmptyString,
  isValidEmail,
  isPositiveInteger,
  isPositiveNumber,
  isNonNegativeInteger,
  isBoolean,
  isValidCourseOutcomeCode,
  isUuid,
  isValidDocumentType,
  isValidNoteOutputType,
  isValidDetailLevel,
  isValidNoteLanguage,
  isValidDifficulty,
  isValidQuizQuestionType,
  isValidQuizStatus,
  isValidIsoDateTime,
  isValidBloomLevel,
  isValidQuestionBankQuestionType,
  isValidQuestionBankSource,
  isValidAnswerRule,
  isValidQuestionPaperStatus,
  isValidUserRole,
  isValidAiFeature,
  isValidOnlineClassPlatform,
  isValidHttpUrl,
  isValidDateOnly,
  isValidTimeOnly,
} from "../src/utils/validation";

test("isNonEmptyString trims and rejects non-strings", () => {
  assert.equal(isNonEmptyString("hello"), true);
  assert.equal(isNonEmptyString("  x  "), true);
  assert.equal(isNonEmptyString(""), false);
  assert.equal(isNonEmptyString("   "), false);
  assert.equal(isNonEmptyString(42), false);
  assert.equal(isNonEmptyString(null), false);
  assert.equal(isNonEmptyString(undefined), false);
});

test("isValidEmail accepts normal addresses, rejects malformed ones", () => {
  assert.equal(isValidEmail("student@college.edu"), true);
  assert.equal(isValidEmail("  a.b+c@sub.domain.in  "), true);
  assert.equal(isValidEmail("no-at-sign"), false);
  assert.equal(isValidEmail("missing@dot"), false);
  assert.equal(isValidEmail("two@@x.com"), false);
  assert.equal(isValidEmail("space in@x.com"), false);
  assert.equal(isValidEmail(""), false);
  assert.equal(isValidEmail(123), false);
});

test("numeric guards", () => {
  assert.equal(isPositiveInteger(1), true);
  assert.equal(isPositiveInteger(0), false);
  assert.equal(isPositiveInteger(-3), false);
  assert.equal(isPositiveInteger(1.5), false);
  assert.equal(isPositiveInteger("3"), false);
  assert.equal(isPositiveNumber(0.5), true);
  assert.equal(isPositiveNumber(0), false);
  assert.equal(isPositiveNumber(Number.NaN), false);
  assert.equal(isPositiveNumber(Number.POSITIVE_INFINITY), false);
  assert.equal(isNonNegativeInteger(0), true);
  assert.equal(isNonNegativeInteger(-1), false);
  assert.equal(isBoolean(true), true);
  assert.equal(isBoolean("true"), false);
  assert.equal(isBoolean(1), false);
});

test("course outcome code + uuid", () => {
  assert.equal(isValidCourseOutcomeCode("CO1"), true);
  assert.equal(isValidCourseOutcomeCode("co12"), true);
  assert.equal(isValidCourseOutcomeCode("CO"), false);
  assert.equal(isValidCourseOutcomeCode("C01"), false);
  assert.equal(isUuid("123e4567-e89b-12d3-a456-426614174000"), true);
  assert.equal(isUuid("123e4567-e89b-12d3-a456"), false);
  assert.equal(isUuid("not-a-uuid"), false);
});

test("enum validators accept only known values", () => {
  assert.equal(isValidDocumentType("syllabus"), true);
  assert.equal(isValidDocumentType("video"), false);
  assert.equal(isValidNoteOutputType("exam_notes"), true);
  assert.equal(isValidNoteOutputType("essay"), false);
  assert.equal(isValidDetailLevel("detailed"), true);
  assert.equal(isValidDetailLevel("huge"), false);
  assert.equal(isValidNoteLanguage("tanglish"), true);
  assert.equal(isValidNoteLanguage("hindi"), false);
  assert.equal(isValidDifficulty("medium"), true);
  assert.equal(isValidDifficulty("extreme"), false);
  assert.equal(isValidQuizQuestionType("mcq"), true);
  assert.equal(isValidQuizQuestionType("essay"), false);
  assert.equal(isValidQuizStatus("published"), true);
  assert.equal(isValidQuizStatus("live"), false);
  assert.equal(isValidBloomLevel("L4"), true);
  assert.equal(isValidBloomLevel("L7"), false);
  assert.equal(isValidQuestionBankQuestionType("descriptive"), true);
  assert.equal(isValidQuestionBankSource("ai_generated"), true);
  assert.equal(isValidQuestionBankSource("internet"), false);
  assert.equal(isValidAnswerRule("answer_any"), true);
  assert.equal(isValidQuestionPaperStatus("approved"), true);
  assert.equal(isValidUserRole("staff"), true);
  assert.equal(isValidUserRole("superadmin"), false);
  assert.equal(isValidAiFeature("rag_query"), true);
  assert.equal(isValidAiFeature("image_generation"), false);
  assert.equal(isValidOnlineClassPlatform("google_meet"), true);
  assert.equal(isValidOnlineClassPlatform("skype"), false);
});

test("date / time / url validators", () => {
  assert.equal(isValidIsoDateTime("2026-12-16T09:00:00.000Z"), true);
  assert.equal(isValidIsoDateTime("not a date"), false);
  assert.equal(isValidIsoDateTime(""), false);
  assert.equal(isValidDateOnly("2026-12-16"), true);
  assert.equal(isValidDateOnly("16-12-2026"), false);
  assert.equal(isValidDateOnly("2026-12-16T09:00:00"), false);
  assert.equal(isValidTimeOnly("09:30"), true);
  assert.equal(isValidTimeOnly("23:59"), true);
  assert.equal(isValidTimeOnly("24:00"), false);
  assert.equal(isValidTimeOnly("9:30"), false);
  assert.equal(isValidHttpUrl("https://example.com/path"), true);
  assert.equal(isValidHttpUrl("http://localhost:5000"), true);
  assert.equal(isValidHttpUrl("ftp://example.com"), false);
  assert.equal(isValidHttpUrl("javascript:alert(1)"), false);
  assert.equal(isValidHttpUrl("example.com"), false);
});
