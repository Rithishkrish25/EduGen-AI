import { Router } from "express";
import {
  createAnnouncementHandler,
  createStaffAssignmentCommentHandler,
  createStudentAssignmentCommentHandler,
  deleteAnnouncementHandler,
  downloadAllSubmissionsHandler,
  getStaffCalendarHandler,
  getStudentCalendarHandler,
  listStaffAnnouncementsHandler,
  listStaffAssignmentCommentsHandler,
  listStudentAnnouncementsHandler,
  listStudentAssignmentCommentsHandler,
  markAnnouncementReadHandler,
  runDeadlineRemindersHandler,
  updateAnnouncementHandler,
} from "../controllers/canvasBundle.controller";
import { authenticate, requireRole } from "../middleware/auth.middleware";

/**
 * Canvas bundle routes. Mounted in app.ts as:
 *   app.use("/api/staff", staffCanvasBundleRoutes)
 *   app.use("/api/student", studentCanvasBundleRoutes)
 *
 * Route-ordering note: POST /class-assignments/reminders/run is a
 * literal segment that must not be captured by
 * /class-assignments/:id/... patterns. It is registered here (this
 * router is mounted before staffClassAssignmentRoutes in app.ts),
 * and no /class-assignments/:id POST route exists, so it cannot be
 * shadowed.
 */

export const staffCanvasBundleRoutes = Router();
staffCanvasBundleRoutes.use(authenticate, requireRole("staff", "admin"));

staffCanvasBundleRoutes.post("/announcements", createAnnouncementHandler);
staffCanvasBundleRoutes.get("/announcements", listStaffAnnouncementsHandler);
staffCanvasBundleRoutes.patch(
  "/announcements/:id",
  updateAnnouncementHandler
);
staffCanvasBundleRoutes.delete(
  "/announcements/:id",
  deleteAnnouncementHandler
);

staffCanvasBundleRoutes.post(
  "/class-assignments/reminders/run",
  runDeadlineRemindersHandler
);
staffCanvasBundleRoutes.get(
  "/class-assignments/:id/submissions/download-all",
  downloadAllSubmissionsHandler
);
staffCanvasBundleRoutes.get(
  "/class-assignments/:id/students/:studentId/comments",
  listStaffAssignmentCommentsHandler
);
staffCanvasBundleRoutes.post(
  "/class-assignments/:id/students/:studentId/comments",
  createStaffAssignmentCommentHandler
);

staffCanvasBundleRoutes.get("/calendar", getStaffCalendarHandler);

export const studentCanvasBundleRoutes = Router();
studentCanvasBundleRoutes.use(authenticate, requireRole("student"));

studentCanvasBundleRoutes.get(
  "/announcements",
  listStudentAnnouncementsHandler
);
studentCanvasBundleRoutes.post(
  "/announcements/:id/read",
  markAnnouncementReadHandler
);

studentCanvasBundleRoutes.get(
  "/class-assignments/:id/comments",
  listStudentAssignmentCommentsHandler
);
studentCanvasBundleRoutes.post(
  "/class-assignments/:id/comments",
  createStudentAssignmentCommentHandler
);

studentCanvasBundleRoutes.get("/calendar", getStudentCalendarHandler);
