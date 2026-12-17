import { NextFunction, Request, Response } from "express";
import { recordAudit } from "../services/audit.service";
import { findUserById } from "../services/auth.service";
import { getDepartmentById } from "../services/department.service";
import { getSemesterById } from "../services/semester.service";
import {
  approveSubjectRequest,
  listPendingSubjectApprovals,
  rejectSubjectRequest,
  requestSubjectForStaff,
  SubjectRequestKind,
} from "../services/subjectApproval.service";
import { handleKnownError } from "../utils/errors";
import {
  isNonEmptyString,
  isPositiveNumber,
  isUuid,
} from "../utils/validation";

function parseKind(value: unknown): SubjectRequestKind | null {
  return value === "new_subject" || value === "assignment" ? value : null;
}

/** Staff adds own subject (code + name) -> goes to admin for approval. */
export async function requestMySubjectHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { subjectCode, subjectName, description, departmentId, semesterId, credits } =
      (req.body ?? {}) as Record<string, unknown>;

    if (!isNonEmptyString(subjectCode)) {
      res.status(400).json({ success: false, message: "Subject code is required" });
      return;
    }
    if (!isNonEmptyString(subjectName)) {
      res.status(400).json({ success: false, message: "Subject name is required" });
      return;
    }
    if (!isUuid(departmentId)) {
      res.status(400).json({ success: false, message: "A valid department is required" });
      return;
    }
    if (!isUuid(semesterId)) {
      res.status(400).json({ success: false, message: "A valid semester is required" });
      return;
    }
    if (!isPositiveNumber(credits) || credits > 10) {
      res
        .status(400)
        .json({ success: false, message: "Credits must be a positive number up to 10" });
      return;
    }
    if (!(await getDepartmentById(departmentId))) {
      res.status(400).json({ success: false, message: "Department not found" });
      return;
    }
    if (!(await getSemesterById(semesterId))) {
      res.status(400).json({ success: false, message: "Semester not found" });
      return;
    }

    const staff = await findUserById(req.user!.id);
    const result = await requestSubjectForStaff(
      req.user!.id,
      staff?.full_name ?? "A staff member",
      {
      subjectCode,
      subjectName,
      description: typeof description === "string" ? description : null,
      departmentId,
      semesterId,
        credits,
      }
    );

    await recordAudit({
      actorUserId: req.user!.id,
      actorRole: req.user!.role,
      action:
        result.kind === "new_subject"
          ? "subject_approval_requested"
          : "subject_assignment_requested",
      entityType: "subject",
      entityId: result.subject.id,
      summary: `Requested ${result.subject.subject_code} - ${result.subject.subject_name} (pending admin approval)`,
    });

    res.status(201).json({
      success: true,
      kind: result.kind,
      status: result.status,
      subject: result.subject,
      message: result.message,
    });
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

export async function listPendingSubjectApprovalsHandler(
  _req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const requests = await listPendingSubjectApprovals();
    res.json({ success: true, requests });
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

export async function approveSubjectRequestHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const kind = parseKind((req.body ?? {}).kind);
    if (!kind || !isUuid(req.params.id)) {
      res.status(400).json({ success: false, message: "Invalid approval request" });
      return;
    }
    const { subject } = await approveSubjectRequest(req.user!.id, kind, req.params.id);
    await recordAudit({
      actorUserId: req.user!.id,
      actorRole: req.user!.role,
      action: "subject_approved",
      entityType: "subject",
      entityId: subject.id,
      summary: `Approved ${subject.subject_code} - ${subject.subject_name} and assigned it to the requesting staff`,
    });
    res.json({
      success: true,
      subject,
      message: `${subject.subject_code} approved and assigned to the staff.`,
    });
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

export async function rejectSubjectRequestHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const kind = parseKind((req.body ?? {}).kind);
    if (!kind || !isUuid(req.params.id)) {
      res.status(400).json({ success: false, message: "Invalid approval request" });
      return;
    }
    const rawReason = (req.body ?? {}).reason;
    const reason =
      typeof rawReason === "string" && rawReason.trim()
        ? rawReason.trim().slice(0, 500)
        : null;
    const { subject } = await rejectSubjectRequest(
      req.user!.id,
      kind,
      req.params.id,
      reason
    );
    await recordAudit({
      actorUserId: req.user!.id,
      actorRole: req.user!.role,
      action: "subject_rejected",
      entityType: "subject",
      entityId: subject.id,
      summary: `Rejected ${subject.subject_code} - ${subject.subject_name}${reason ? `: ${reason}` : ""}`,
    });
    res.json({
      success: true,
      subject,
      message: `${subject.subject_code} request rejected.`,
    });
  } catch (error) {
    handleKnownError(error, res, next);
  }
}
