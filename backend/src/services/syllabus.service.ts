/**
 * syllabus.service.ts — store a parsed syllabus as the subject's
 * units + topics (replacing the previous structure), so question
 * generation draws from the uploaded syllabus topics.
 *
 * Replacement is reference-safe: units are upserted by unit_number
 * (existing unit ids survive, so documents/papers pointing at them
 * keep working), topics of each unit are replaced wholesale (topic
 * foreign keys are ON DELETE SET NULL), and units absent from the new
 * syllabus are removed only when nothing references them — a unit
 * still referenced by assignments etc. is kept and reported.
 *
 * Course outcomes found in the syllabus (CO1..CO5) are stored in the
 * existing course_outcomes table: missing COs are inserted and
 * placeholder descriptions are filled, but a CO description staff
 * already wrote is never overwritten. The course code/title from the
 * syllabus header likewise only fill empty/placeholder subject
 * fields; a mismatch with the subject staff uploaded to is reported
 * as a warning instead of silently renaming their subject. Because
 * the question-paper wizard auto-builds the exam title from the
 * subject code + name, filling those placeholders also fills the
 * exam-title default.
 */

import { pool } from "../config/database";
import {
  isPlaceholderCourseOutcomeDescription,
  isPlaceholderSubjectCode,
  isPlaceholderSubjectTitle,
  normalizeSubjectCode,
  ParsedSyllabus,
} from "../utils/syllabusParser";

export interface ApplySyllabusResult {
  unitCount: number;
  topicCount: number;
  /** Unit numbers kept because other data still references them. */
  keptUnitNumbers: number[];
  /** COs detected in the syllabus. */
  courseOutcomeCount: number;
  /** COs newly inserted, or placeholder descriptions filled. */
  courseOutcomesApplied: number;
  /** Detected COs left as staff already wrote them. */
  courseOutcomesKept: number;
  detectedCourseCode: string | null;
  detectedCourseTitle: string | null;
  /** True when a placeholder subject title was filled from the syllabus. */
  subjectTitleFilled: boolean;
  /** True when a placeholder subject code was filled from the syllabus. */
  subjectCodeFilled: boolean;
  /** Human-readable notes, e.g. syllabus/subject code mismatch. */
  warnings: string[];
}

export async function applySyllabusToSubject(
  subjectId: string,
  parsed: ParsedSyllabus
): Promise<ApplySyllabusResult> {
  if (parsed.units.length === 0) {
    throw new Error("Cannot apply a syllabus with no units");
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const existing = await client.query<{ id: string; unit_number: number }>(
      `SELECT id, unit_number FROM units WHERE subject_id = $1`,
      [subjectId]
    );
    const existingByNumber = new Map(
      existing.rows.map((row) => [row.unit_number, row.id])
    );
    const parsedNumbers = new Set(parsed.units.map((unit) => unit.unitNumber));

    let topicCount = 0;
    for (const unit of parsed.units) {
      let unitId = existingByNumber.get(unit.unitNumber);
      if (unitId) {
        await client.query(
          `UPDATE units
             SET unit_title = $1, description = $2, display_order = $3,
                 updated_at = CURRENT_TIMESTAMP
           WHERE id = $4`,
          [unit.title, unit.description, unit.unitNumber, unitId]
        );
      } else {
        const inserted = await client.query<{ id: string }>(
          `INSERT INTO units (subject_id, unit_number, unit_title, description, display_order)
           VALUES ($1, $2, $3, $4, $5)
           RETURNING id`,
          [subjectId, unit.unitNumber, unit.title, unit.description, unit.unitNumber]
        );
        unitId = inserted.rows[0].id;
      }

      // Replace this unit's topics with the syllabus topics.
      await client.query(`DELETE FROM topics WHERE unit_id = $1`, [unitId]);
      for (let index = 0; index < unit.topics.length; index += 1) {
        const topic = unit.topics[index];
        await client.query(
          `INSERT INTO topics (unit_id, topic_name, description, display_order)
           VALUES ($1, $2, $3, $4)`,
          [unitId, topic.name, topic.description, index + 1]
        );
        topicCount += 1;
      }
    }

    // Units no longer in the syllabus: remove when unreferenced.
    const keptUnitNumbers: number[] = [];
    for (const row of existing.rows) {
      if (parsedNumbers.has(row.unit_number)) continue;
      await client.query(`DELETE FROM topics WHERE unit_id = $1`, [row.id]);
      await client.query("SAVEPOINT remove_stale_unit");
      try {
        await client.query(`DELETE FROM units WHERE id = $1`, [row.id]);
        await client.query("RELEASE SAVEPOINT remove_stale_unit");
      } catch {
        await client.query("ROLLBACK TO SAVEPOINT remove_stale_unit");
        await client.query("RELEASE SAVEPOINT remove_stale_unit");
        keptUnitNumbers.push(row.unit_number);
      }
    }

    /* ---- Course outcomes from the syllabus (CO1..CO5) ---- */
    let courseOutcomesApplied = 0;
    let courseOutcomesKept = 0;
    if (parsed.courseOutcomes.length > 0) {
      const existingCos = await client.query<{
        id: string;
        co_code: string;
        description: string;
      }>(
        `SELECT id, co_code, description FROM course_outcomes
          WHERE subject_id = $1`,
        [subjectId]
      );
      const existingCoByCode = new Map(
        existingCos.rows.map((row) => [row.co_code.toUpperCase(), row])
      );
      for (const outcome of parsed.courseOutcomes) {
        const existingCo = existingCoByCode.get(outcome.coCode);
        if (!existingCo) {
          await client.query(
            `INSERT INTO course_outcomes (subject_id, co_code, description)
             VALUES ($1, $2, $3)
             ON CONFLICT (subject_id, co_code) DO NOTHING`,
            [subjectId, outcome.coCode, outcome.description]
          );
          courseOutcomesApplied += 1;
        } else if (
          isPlaceholderCourseOutcomeDescription(
            existingCo.description,
            outcome.coCode
          )
        ) {
          await client.query(
            `UPDATE course_outcomes
                SET description = $1, updated_at = CURRENT_TIMESTAMP
              WHERE id = $2`,
            [outcome.description, existingCo.id]
          );
          courseOutcomesApplied += 1;
        } else {
          // Staff already wrote this CO — keep theirs.
          courseOutcomesKept += 1;
        }
      }
    }

    /* ---- Course code/title from the syllabus header ---- */
    const warnings: string[] = [];
    let subjectTitleFilled = false;
    let subjectCodeFilled = false;
    const subjectResult = await client.query<{
      subject_code: string;
      subject_name: string;
    }>(`SELECT subject_code, subject_name FROM subjects WHERE id = $1`, [
      subjectId,
    ]);
    const subject = subjectResult.rows[0];
    if (subject) {
      if (
        parsed.courseTitle &&
        isPlaceholderSubjectTitle(subject.subject_name, subject.subject_code)
      ) {
        await client.query(
          `UPDATE subjects
              SET subject_name = $1, updated_at = CURRENT_TIMESTAMP
            WHERE id = $2`,
          [parsed.courseTitle.slice(0, 200), subjectId]
        );
        subjectTitleFilled = true;
      } else if (
        parsed.courseTitle &&
        subject.subject_name.trim().toLowerCase() !==
          parsed.courseTitle.trim().toLowerCase() &&
        !subject.subject_name
          .toLowerCase()
          .includes(parsed.courseTitle.toLowerCase()) &&
        !parsed.courseTitle
          .toLowerCase()
          .includes(subject.subject_name.trim().toLowerCase())
      ) {
        warnings.push(
          `Syllabus title detected as "${parsed.courseTitle}"; the subject title "${subject.subject_name}" was kept.`
        );
      }

      if (parsed.courseCode) {
        if (isPlaceholderSubjectCode(subject.subject_code)) {
          const clash = await client.query<{ id: string }>(
            `SELECT id FROM subjects WHERE UPPER(subject_code) = $1 AND id <> $2`,
            [parsed.courseCode.toUpperCase(), subjectId]
          );
          if (clash.rows.length === 0) {
            await client.query("SAVEPOINT fill_subject_code");
            try {
              await client.query(
                `UPDATE subjects
                    SET subject_code = $1, updated_at = CURRENT_TIMESTAMP
                  WHERE id = $2`,
                [parsed.courseCode.toUpperCase().slice(0, 30), subjectId]
              );
              await client.query("RELEASE SAVEPOINT fill_subject_code");
              subjectCodeFilled = true;
            } catch {
              await client.query("ROLLBACK TO SAVEPOINT fill_subject_code");
              await client.query("RELEASE SAVEPOINT fill_subject_code");
              warnings.push(
                `Syllabus course code ${parsed.courseCode} could not be applied to this subject.`
              );
            }
          } else {
            warnings.push(
              `Syllabus course code ${parsed.courseCode} already belongs to another subject, so it was not applied here.`
            );
          }
        } else if (
          normalizeSubjectCode(subject.subject_code) !==
          normalizeSubjectCode(parsed.courseCode)
        ) {
          warnings.push(
            `This syllabus is for ${parsed.courseCode}, but it was uploaded to subject ${subject.subject_code}. Units, topics and course outcomes were applied to ${subject.subject_code} — check this is the right subject.`
          );
        }
      }
    }

    await client.query("COMMIT");
    return {
      unitCount: parsed.units.length,
      topicCount,
      keptUnitNumbers,
      courseOutcomeCount: parsed.courseOutcomes.length,
      courseOutcomesApplied,
      courseOutcomesKept,
      detectedCourseCode: parsed.courseCode,
      detectedCourseTitle: parsed.courseTitle,
      subjectTitleFilled,
      subjectCodeFilled,
      warnings,
    };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
