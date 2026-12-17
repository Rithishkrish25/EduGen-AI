import { Router } from "express";
import {
  createClassAssignmentHandler,
  deleteClassAssignmentHandler,
  downloadOwnSubmissionHandler,
  downloadSubmissionForStaffHandler,
  getStaffClassAssignmentHandler,
  getStudentClassAssignmentHandler,
  gradeSubmissionHandler,
  listStaffClassAssignmentsHandler,
  listStudentClassAssignmentsHandler,
  submitClassAssignmentHandler,
  updateClassAssignmentHandler,
} from "../controllers/classAssignment.controller";
import { authenticate, requireRole } from "../middleware/auth.middleware";

/**
 * Canvas-style class assignments.
 * Mounted in app.ts as:
 *   app.use("/api/staff", staffClassAssignmentRoutes)
 *   app.use("/api/student", studentClassAssignmentRoutes)
 * Distinct from the question-paper generator at
 * /api/staff/assignments (assignment.routes.ts), which is untouched.
 */

export const staffClassAssignmentRoutes = Router();
staffClassAssignmentRoutes.use(authenticate, requireRole("staff", "admin"));

staffClassAssignmentRoutes.post(
  "/class-assignments",
  createClassAssignmentHandler
);
staffClassAssignmentRoutes.get(
  "/class-assignments",
  listStaffClassAssignmentsHandler
);
staffClassAssignmentRoutes.get(
  "/class-assignments/:id",
  getStaffClassAssignmentHandler
);
staffClassAssignmentRoutes.patch(
  "/class-assignments/:id",
  updateClassAssignmentHandler
);
staffClassAssignmentRoutes.delete(
  "/class-assignments/:id",
  deleteClassAssignmentHandler
);
staffClassAssignmentRoutes.get(
  "/class-assignments/:id/submissions/:submissionId/download",
  downloadSubmissionForStaffHandler
);
staffClassAssignmentRoutes.patch(
  "/class-assignments/:id/submissions/:submissionId/grade",
  gradeSubmissionHandler
);

export const studentClassAssignmentRoutes = Router();
studentClassAssignmentRoutes.use(authenticate, requireRole("student"));

studentClassAssignmentRoutes.get(
  "/class-assignments",
  listStudentClassAssignmentsHandler
);
studentClassAssignmentRoutes.get(
  "/class-assignments/:id",
  getStudentClassAssignmentHandler
);
studentClassAssignmentRoutes.post(
  "/class-assignments/:id/submit",
  submitClassAssignmentHandler
);
studentClassAssignmentRoutes.get(
  "/class-assignments/:id/download",
  downloadOwnSubmissionHandler
);
