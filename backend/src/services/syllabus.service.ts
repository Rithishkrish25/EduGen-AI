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
 */

import { pool } from "../config/database";
import { ParsedSyllabus } from "../utils/syllabusParser";

export interface ApplySyllabusResult {
  unitCount: number;
  topicCount: number;
  /** Unit numbers kept because other data still references them. */
  keptUnitNumbers: number[];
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

    await client.query("COMMIT");
    return { unitCount: parsed.units.length, topicCount, keptUnitNumbers };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
