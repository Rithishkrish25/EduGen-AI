import { Router } from "express";
import {
  addGroupMemberStaffHandler,
  allocatePeerReviewsHandler,
  createGroupStaffHandler,
  createGroupStudentHandler,
  deleteGroupStaffHandler,
  downloadGroupSubmissionHandler,
  downloadPeerReviewFileHandler,
  getStaffPeerGroupHandler,
  getStudentPeerGroupHandler,
  joinGroupStudentHandler,
  leaveGroupStudentHandler,
  listStaffPeerReviewsHandler,
  listStudentPeerReviewsHandler,
  removeGroupMemberStaffHandler,
  groupSubmitHandler,
  submitPeerReviewHandler,
  updatePeerGroupSettingsHandler,
} from "../controllers/peerGroup.controller";
import { authenticate, requireRole } from "../middleware/auth.middleware";

/**
 * Canvas-style peer review + group assignments for Class Assignments.
 * Mounted in app.ts as:
 *   app.use("/api/staff", staffPeerGroupRoutes)
 *   app.use("/api/student", studentPeerGroupRoutes)
 * All paths are sub-resources of an existing class assignment, so
 * they never collide with classAssignment.routes patterns.
 */

export const staffPeerGroupRoutes = Router();
staffPeerGroupRoutes.use(authenticate, requireRole("staff", "admin"));

staffPeerGroupRoutes.get(
  "/class-assignments/:id/peer-group",
  getStaffPeerGroupHandler
);
staffPeerGroupRoutes.patch(
  "/class-assignments/:id/peer-group/settings",
  updatePeerGroupSettingsHandler
);
staffPeerGroupRoutes.post(
  "/class-assignments/:id/groups",
  createGroupStaffHandler
);
staffPeerGroupRoutes.delete(
  "/class-assignments/:id/groups/:groupId",
  deleteGroupStaffHandler
);
staffPeerGroupRoutes.post(
  "/class-assignments/:id/groups/:groupId/members",
  addGroupMemberStaffHandler
);
staffPeerGroupRoutes.delete(
  "/class-assignments/:id/groups/:groupId/members/:studentId",
  removeGroupMemberStaffHandler
);
staffPeerGroupRoutes.post(
  "/class-assignments/:id/peer-reviews/allocate",
  allocatePeerReviewsHandler
);
staffPeerGroupRoutes.get(
  "/class-assignments/:id/peer-reviews",
  listStaffPeerReviewsHandler
);

export const studentPeerGroupRoutes = Router();
studentPeerGroupRoutes.use(authenticate, requireRole("student"));

studentPeerGroupRoutes.get(
  "/class-assignments/:id/peer-group",
  getStudentPeerGroupHandler
);
studentPeerGroupRoutes.post(
  "/class-assignments/:id/groups",
  createGroupStudentHandler
);
studentPeerGroupRoutes.post(
  "/class-assignments/:id/groups/:groupId/join",
  joinGroupStudentHandler
);
studentPeerGroupRoutes.post(
  "/class-assignments/:id/groups/:groupId/leave",
  leaveGroupStudentHandler
);
studentPeerGroupRoutes.post(
  "/class-assignments/:id/group-submit",
  groupSubmitHandler
);
studentPeerGroupRoutes.get(
  "/class-assignments/:id/group-submission/download",
  downloadGroupSubmissionHandler
);
studentPeerGroupRoutes.get(
  "/class-assignments/:id/peer-reviews",
  listStudentPeerReviewsHandler
);
studentPeerGroupRoutes.post(
  "/class-assignments/:id/peer-reviews/:reviewId",
  submitPeerReviewHandler
);
studentPeerGroupRoutes.get(
  "/class-assignments/:id/peer-reviews/:reviewId/download",
  downloadPeerReviewFileHandler
);
