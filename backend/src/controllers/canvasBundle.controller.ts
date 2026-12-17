import { NextFunction, Request, Response } from "express";
import {
  buildSubmissionsZip,
  createAnnouncement,
  createStaffAssignmentComment,
  createStudentAssignmentComment,
  deleteAnnouncement,
  getStaffCalendar,
  getStudentCalendar,
  listStaffAnnouncements,
  listStaffAssignmentComments,
  listStudentAnnouncements,
  listStudentAssignmentComments,
  markAnnouncementRead,
  sendDueDeadlineReminders,
  updateAnnouncement,
} from "../services/canvasBundle.service";
import { parseCalendarRange } from "../utils/canvasBundle";
import { ValidationError, handleKnownError } from "../utils/errors";
import { isUuid } from "../utils/validation";

/**
 * Canvas bundle handlers: announcements, assignment comments, bulk
 * submission ZIP, calendar aggregate, deadline-reminder run.
 * Mounted via routes/canvasBundle.routes.ts under /api/staff and
 * /api/student.
 */

function invalidId(res: Response, label: string): void {
  res.status(400).json({ success: false, message: `Invalid ${label}` });
}

/* ------------------------------------------------------------------ */
/* Staff announcements                                                 */
/* ------------------------------------------------------------------ */

export async function createAnnouncementHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const announcement = await createAnnouncement(
      req.user!.id,
      req.user!.role,
      req.body ?? {}
    );
    res.status(201).json({ success: true, announcement });
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

export async function listStaffAnnouncementsHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const announcements = await listStaffAnnouncements(req.user!.id);
    res.json({ success: true, announcements });
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

export async function updateAnnouncementHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { id } = req.params;
    if (!isUuid(id)) return invalidId(res, "announcement id");
    const announcement = await updateAnnouncement(
      id,
      req.user!.id,
      req.body ?? {}
    );
    res.json({ success: true, announcement });
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

export async function deleteAnnouncementHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { id } = req.params;
    if (!isUuid(id)) return invalidId(res, "announcement id");
    await deleteAnnouncement(id, req.user!.id);
    res.json({ success: true, message: "Announcement deleted" });
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

/* ------------------------------------------------------------------ */
/* Student announcements                                               */
/* ------------------------------------------------------------------ */

export async function listStudentAnnouncementsHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const announcements = await listStudentAnnouncements(req.user!.id);
    res.json({ success: true, announcements });
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

export async function markAnnouncementReadHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { id } = req.params;
    if (!isUuid(id)) return invalidId(res, "announcement id");
    const announcement = await markAnnouncementRead(id, req.user!.id);
    res.json({ success: true, announcement });
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

/* ------------------------------------------------------------------ */
/* Assignment comments                                                 */
/* ------------------------------------------------------------------ */

export async function listStudentAssignmentCommentsHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { id } = req.params;
    if (!isUuid(id)) return invalidId(res, "assignment id");
    const comments = await listStudentAssignmentComments(id, req.user!.id);
    res.json({ success: true, comments });
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

export async function createStudentAssignmentCommentHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { id } = req.params;
    if (!isUuid(id)) return invalidId(res, "assignment id");
    const comment = await createStudentAssignmentComment(
      id,
      req.user!.id,
      req.body ?? {}
    );
    res.status(201).json({ success: true, comment });
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

export async function listStaffAssignmentCommentsHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { id, studentId } = req.params;
    if (!isUuid(id)) return invalidId(res, "assignment id");
    if (!isUuid(studentId)) return invalidId(res, "student id");
    const comments = await listStaffAssignmentComments(
      id,
      studentId,
      req.user!.id,
      req.user!.role
    );
    res.json({ success: true, comments });
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

export async function createStaffAssignmentCommentHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { id, studentId } = req.params;
    if (!isUuid(id)) return invalidId(res, "assignment id");
    if (!isUuid(studentId)) return invalidId(res, "student id");
    const comment = await createStaffAssignmentComment(
      id,
      studentId,
      req.user!.id,
      req.user!.role,
      req.body ?? {}
    );
    res.status(201).json({ success: true, comment });
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

/* ------------------------------------------------------------------ */
/* Bulk download + reminders                                           */
/* ------------------------------------------------------------------ */

export async function downloadAllSubmissionsHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { id } = req.params;
    if (!isUuid(id)) return invalidId(res, "assignment id");
    const zip = await buildSubmissionsZip(id, req.user!.id, req.user!.role);
    const safeName = zip.fileName.replace(/["\r\n]/g, "_");
    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Length", zip.buffer.length);
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(zip.fileName)}`
    );
    res.send(zip.buffer);
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

export async function runDeadlineRemindersHandler(
  _req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const counts = await sendDueDeadlineReminders();
    res.json({ success: true, counts, ...counts });
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

/* ------------------------------------------------------------------ */
/* Calendar                                                            */
/* ------------------------------------------------------------------ */

function calendarRangeFromQuery(req: Request) {
  const from = typeof req.query.from === "string" ? req.query.from : undefined;
  const to = typeof req.query.to === "string" ? req.query.to : undefined;
  const range = parseCalendarRange(from, to);
  if (!range) {
    throw new ValidationError(
      "from/to must be valid dates with from <= to and a range of at most one year"
    );
  }
  return range;
}

export async function getStudentCalendarHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const events = await getStudentCalendar(
      req.user!.id,
      calendarRangeFromQuery(req)
    );
    res.json({ success: true, events });
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

export async function getStaffCalendarHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const events = await getStaffCalendar(
      req.user!.id,
      req.user!.role,
      calendarRangeFromQuery(req)
    );
    res.json({ success: true, events });
  } catch (error) {
    handleKnownError(error, res, next);
  }
}
