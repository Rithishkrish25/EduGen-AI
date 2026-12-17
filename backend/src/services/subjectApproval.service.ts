import { pool } from "../config/database";
import { ConflictError, NotFoundError } from "../utils/errors";
import { decideSubjectRequest } from "../utils/subjectApprovalDecision";
import { notifyRole, notifyUser } from "./notifications.service";
import {
  getSubjectWithRelationsById,
  SubjectInput,
  SubjectResponse,
} from "./subject.service";

export type SubjectRequestKind = "new_subject" | "assignment";

export interface SubjectRequestResult {
  kind: SubjectRequestKind;
  status: "pending_approval";
  subject: SubjectResponse;
  message: string;
}

export interface PendingSubjectApproval {
  id: string; // subject id for new_subject, request id for assignment
  kind: SubjectRequestKind;
  subject_id: string;
  subject_code: string;
  subject_name: string;
  department_name: string;
  department_code: string;
  semester_number: number;
  semester_name: string;
  credits: number;
  staff_id: string;
  staff_full_name: string;
  staff_email: string;
  requested_at: string;
}

/**
 * Staff adds a subject. New code -> subject created as pending_approval
 * (inactive, unusable for question papers) until an admin approves.
 * Existing approved code -> assignment request instead of a duplicate.
 */
export async function requestSubjectForStaff(
  staffId: string,
  staffName: string,
  input: SubjectInput
): Promise<SubjectRequestResult> {
  const code = input.subjectCode.trim().toUpperCase();
  const existing = await pool.query<{
    id: string;
    approval_status: string;
    created_by: string | null;
  }>(
    `SELECT id, approval_status, created_by FROM subjects WHERE subject_code = $1`,
    [code]
  );
  const found = existing.rows[0];

  if (found && found.approval_status === "approved") {
    const assigned = await pool.query(
      `SELECT 1 FROM staff_subject_assignments
       WHERE staff_id = $1 AND subject_id = $2 AND is_active = TRUE`,
      [staffId, found.id]
    );
    const assignedDecision = decideSubjectRequest({
      existingStatus: "approved",
      existingCreatedBy: found.created_by,
      staffId,
      alreadyAssigned: (assigned.rowCount ?? 0) > 0,
      assignmentRequestPending: false,
    });
    if (assignedDecision === "already_assigned") {
      throw new ConflictError("This subject is already assigned to you");
    }
    const pending = await pool.query(
      `SELECT 1 FROM subject_assignment_requests
       WHERE staff_id = $1 AND subject_id = $2 AND status = 'pending_approval'`,
      [staffId, found.id]
    );
    if (
      decideSubjectRequest({
        existingStatus: "approved",
        existingCreatedBy: found.created_by,
        staffId,
        alreadyAssigned: false,
        assignmentRequestPending: (pending.rowCount ?? 0) > 0,
      }) === "assignment_already_pending"
    ) {
      throw new ConflictError(
        "Your request for this subject is already waiting for admin approval"
      );
    }
    await pool.query(
      `INSERT INTO subject_assignment_requests (staff_id, subject_id)
       VALUES ($1, $2)`,
      [staffId, found.id]
    );
    const subject = await getSubjectWithRelationsById(found.id);
    await notifyRole("admin", {
      type: "general",
      title: "Subject assignment request",
      body: `${staffName} requested assignment to ${code} - ${subject?.subject_name ?? ""}.`,
      link: "/admin/subjects",
    });
    return {
      kind: "assignment",
      status: "pending_approval",
      subject: subject!,
      message:
        "This subject already exists. Your assignment request has gone to the admin for approval.",
    };
  }

  if (found && found.approval_status === "pending_approval") {
    throw new ConflictError(
      found.created_by === staffId
        ? "You already added this subject and it is waiting for admin approval"
        : "This subject code is already waiting for admin approval"
    );
  }

  let subjectId: string;
  if (found && found.approval_status === "rejected") {
    // Resubmit a previously rejected code with the new details.
    await pool.query(
      `UPDATE subjects SET subject_name = $1, description = $2, department_id = $3,
              semester_id = $4, credits = $5, created_by = $6, is_active = FALSE,
              approval_status = 'pending_approval', rejection_reason = NULL,
              reviewed_by = NULL, reviewed_at = NULL, updated_at = CURRENT_TIMESTAMP
       WHERE id = $7`,
      [
        input.subjectName.trim(),
        input.description?.trim() || null,
        input.departmentId,
        input.semesterId,
        input.credits,
        staffId,
        found.id,
      ]
    );
    subjectId = found.id;
  } else {
    const inserted = await pool.query<{ id: string }>(
      `INSERT INTO subjects (subject_code, subject_name, description, department_id,
                             semester_id, credits, created_by, is_active, approval_status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, FALSE, 'pending_approval')
       RETURNING id`,
      [
        code,
        input.subjectName.trim(),
        input.description?.trim() || null,
        input.departmentId,
        input.semesterId,
        input.credits,
        staffId,
      ]
    );
    subjectId = inserted.rows[0].id;
  }

  const subject = await getSubjectWithRelationsById(subjectId);
  await notifyRole("admin", {
    type: "general",
    title: "New subject approval request",
    body: `${staffName} added ${code} - ${input.subjectName.trim()} and it is waiting for approval.`,
    link: "/admin/subjects",
  });
  return {
    kind: "new_subject",
    status: "pending_approval",
    subject: subject!,
    message:
      "Subject added. It has gone to the admin for approval — you can use it after the admin accepts it.",
  };
}

export async function listPendingSubjectApprovals(): Promise<
  PendingSubjectApproval[]
> {
  const result = await pool.query<
    Omit<PendingSubjectApproval, "credits"> & { credits: string }
  >(
    `SELECT sub.id AS id, 'new_subject' AS kind, sub.id AS subject_id,
            sub.subject_code, sub.subject_name, d.name AS department_name,
            d.code AS department_code, sem.semester_number, sem.name AS semester_name,
            sub.credits, u.id AS staff_id, u.full_name AS staff_full_name,
            u.email AS staff_email, sub.created_at AS requested_at
     FROM subjects sub
     JOIN departments d ON d.id = sub.department_id
     JOIN semesters sem ON sem.id = sub.semester_id
     JOIN users u ON u.id = sub.created_by
     WHERE sub.approval_status = 'pending_approval'
     UNION ALL
     SELECT sar.id AS id, 'assignment' AS kind, sub.id AS subject_id,
            sub.subject_code, sub.subject_name, d.name AS department_name,
            d.code AS department_code, sem.semester_number, sem.name AS semester_name,
            sub.credits, u.id AS staff_id, u.full_name AS staff_full_name,
            u.email AS staff_email, sar.created_at AS requested_at
     FROM subject_assignment_requests sar
     JOIN subjects sub ON sub.id = sar.subject_id
     JOIN departments d ON d.id = sub.department_id
     JOIN semesters sem ON sem.id = sub.semester_id
     JOIN users u ON u.id = sar.staff_id
     WHERE sar.status = 'pending_approval'
     ORDER BY requested_at ASC`
  );
  return result.rows.map((row) => ({ ...row, credits: Number(row.credits) }));
}

async function assignStaffToSubject(
  staffId: string,
  subjectId: string,
  assignedBy: string
): Promise<void> {
  await pool.query(
    `INSERT INTO staff_subject_assignments (staff_id, subject_id, assigned_by)
     VALUES ($1, $2, $3)
     ON CONFLICT (staff_id, subject_id) WHERE is_active = TRUE DO NOTHING`,
    [staffId, subjectId, assignedBy]
  );
}

export async function approveSubjectRequest(
  adminId: string,
  kind: SubjectRequestKind,
  id: string
): Promise<{ subject: SubjectResponse; staffId: string }> {
  if (kind === "new_subject") {
    const result = await pool.query<{ created_by: string }>(
      `UPDATE subjects SET approval_status = 'approved', is_active = TRUE,
              rejection_reason = NULL, reviewed_by = $1,
              reviewed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
       WHERE id = $2 AND approval_status = 'pending_approval'
       RETURNING created_by`,
      [adminId, id]
    );
    if (result.rowCount === 0) {
      throw new NotFoundError("Pending subject not found");
    }
    const staffId = result.rows[0].created_by;
    await assignStaffToSubject(staffId, id, adminId);
    const subject = await getSubjectWithRelationsById(id);
    await notifyUser(staffId, {
      type: "account_approved",
      title: "Subject approved",
      body: `${subject?.subject_code} - ${subject?.subject_name} is approved and assigned to you. You can now generate question papers for it.`,
      link: "/staff/subjects",
    });
    return { subject: subject!, staffId };
  }

  const result = await pool.query<{ staff_id: string; subject_id: string }>(
    `UPDATE subject_assignment_requests SET status = 'approved',
            rejection_reason = NULL, reviewed_by = $1,
            reviewed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
     WHERE id = $2 AND status = 'pending_approval'
     RETURNING staff_id, subject_id`,
    [adminId, id]
  );
  if (result.rowCount === 0) {
    throw new NotFoundError("Pending assignment request not found");
  }
  const { staff_id: staffId, subject_id: subjectId } = result.rows[0];
  await assignStaffToSubject(staffId, subjectId, adminId);
  const subject = await getSubjectWithRelationsById(subjectId);
  await notifyUser(staffId, {
    type: "account_approved",
    title: "Subject assignment approved",
    body: `${subject?.subject_code} - ${subject?.subject_name} is now assigned to you.`,
    link: "/staff/subjects",
  });
  return { subject: subject!, staffId };
}

export async function rejectSubjectRequest(
  adminId: string,
  kind: SubjectRequestKind,
  id: string,
  reason: string | null
): Promise<{ subject: SubjectResponse; staffId: string }> {
  if (kind === "new_subject") {
    const result = await pool.query<{ created_by: string }>(
      `UPDATE subjects SET approval_status = 'rejected', is_active = FALSE,
              rejection_reason = $1, reviewed_by = $2,
              reviewed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
       WHERE id = $3 AND approval_status = 'pending_approval'
       RETURNING created_by`,
      [reason, adminId, id]
    );
    if (result.rowCount === 0) {
      throw new NotFoundError("Pending subject not found");
    }
    const staffId = result.rows[0].created_by;
    const subject = await getSubjectWithRelationsById(id);
    await notifyUser(staffId, {
      type: "general",
      title: "Subject not approved",
      body: `${subject?.subject_code} - ${subject?.subject_name} was not approved.${reason ? ` Reason: ${reason}` : ""}`,
      link: "/staff/subjects",
    });
    return { subject: subject!, staffId };
  }

  const result = await pool.query<{ staff_id: string; subject_id: string }>(
    `UPDATE subject_assignment_requests SET status = 'rejected',
            rejection_reason = $1, reviewed_by = $2,
            reviewed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
     WHERE id = $3 AND status = 'pending_approval'
     RETURNING staff_id, subject_id`,
    [reason, adminId, id]
  );
  if (result.rowCount === 0) {
    throw new NotFoundError("Pending assignment request not found");
  }
  const { staff_id: staffId, subject_id: subjectId } = result.rows[0];
  const subject = await getSubjectWithRelationsById(subjectId);
  await notifyUser(staffId, {
    type: "general",
    title: "Subject assignment not approved",
    body: `Your request for ${subject?.subject_code} - ${subject?.subject_name} was not approved.${reason ? ` Reason: ${reason}` : ""}`,
    link: "/staff/subjects",
  });
  return { subject: subject!, staffId };
}
