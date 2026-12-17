import { Router } from "express";
import {
  createResourceHandler,
  deleteResourceHandler,
  downloadStaffResourceHandler,
  downloadStudentResourceHandler,
  getStaffAttendanceHandler,
  getStaffGradebookHandler,
  getStudentAttendanceHandler,
  getStudentGradesHandler,
  listStaffResourcesHandler,
  listStudentResourcesHandler,
  markStaffAttendanceHandler,
  staffDiscussionHandlers,
  studentDiscussionHandlers,
  updateDiscussionHandler,
} from "../controllers/phase2Lms.controller";
import { authenticate, requireRole } from "../middleware/auth.middleware";

/**
 * Phase-2 LMS routes. Mounted in app.ts as:
 *   app.use("/api/staff", staffPhase2LmsRoutes)
 *   app.use("/api/student", studentPhase2LmsRoutes)
 */

export const staffPhase2LmsRoutes = Router();
staffPhase2LmsRoutes.use(authenticate, requireRole("staff", "admin"));

staffPhase2LmsRoutes.get("/attendance", getStaffAttendanceHandler);
staffPhase2LmsRoutes.post("/attendance", markStaffAttendanceHandler);
staffPhase2LmsRoutes.get("/gradebook", getStaffGradebookHandler);

staffPhase2LmsRoutes.post("/resources", createResourceHandler);
staffPhase2LmsRoutes.get("/resources", listStaffResourcesHandler);
staffPhase2LmsRoutes.delete("/resources/:id", deleteResourceHandler);
staffPhase2LmsRoutes.get(
  "/resources/:id/download",
  downloadStaffResourceHandler
);

staffPhase2LmsRoutes.get("/discussions", staffDiscussionHandlers.list);
staffPhase2LmsRoutes.post("/discussions", staffDiscussionHandlers.create);
staffPhase2LmsRoutes.get("/discussions/:id", staffDiscussionHandlers.get);
staffPhase2LmsRoutes.post(
  "/discussions/:id/replies",
  staffDiscussionHandlers.reply
);
staffPhase2LmsRoutes.patch("/discussions/:id", updateDiscussionHandler);
staffPhase2LmsRoutes.delete("/discussions/:id", staffDiscussionHandlers.remove);
staffPhase2LmsRoutes.delete(
  "/discussions/:id/replies/:replyId",
  staffDiscussionHandlers.removeReply
);

export const studentPhase2LmsRoutes = Router();
studentPhase2LmsRoutes.use(authenticate, requireRole("student"));

studentPhase2LmsRoutes.get("/attendance", getStudentAttendanceHandler);
studentPhase2LmsRoutes.get("/grades", getStudentGradesHandler);

studentPhase2LmsRoutes.get("/resources", listStudentResourcesHandler);
studentPhase2LmsRoutes.get(
  "/resources/:id/download",
  downloadStudentResourceHandler
);

studentPhase2LmsRoutes.get("/discussions", studentDiscussionHandlers.list);
studentPhase2LmsRoutes.post("/discussions", studentDiscussionHandlers.create);
studentPhase2LmsRoutes.get("/discussions/:id", studentDiscussionHandlers.get);
studentPhase2LmsRoutes.post(
  "/discussions/:id/replies",
  studentDiscussionHandlers.reply
);
studentPhase2LmsRoutes.delete(
  "/discussions/:id",
  studentDiscussionHandlers.remove
);
studentPhase2LmsRoutes.delete(
  "/discussions/:id/replies/:replyId",
  studentDiscussionHandlers.removeReply
);
