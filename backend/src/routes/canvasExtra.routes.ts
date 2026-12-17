import { Router } from "express";
import {
  addModuleItemHandler,
  createInboxThreadHandler,
  createModuleHandler,
  createOutcomeLinkHandler,
  deleteModuleHandler,
  deleteModuleItemHandler,
  deleteOutcomeLinkHandler,
  getInboxThreadHandler,
  getStaffOutcomesHandler,
  getStudentOutcomesHandler,
  listInboxContactsHandler,
  listInboxThreadsHandler,
  listStaffModulesHandler,
  listStudentModulesHandler,
  markInboxThreadReadHandler,
  reorderModuleItemsHandler,
  reorderModulesHandler,
  replyToInboxThreadHandler,
  setModuleItemCompletionHandler,
  updateModuleHandler,
  updateModuleItemHandler,
} from "../controllers/canvasExtra.controller";
import { authenticate, requireRole } from "../middleware/auth.middleware";

/**
 * Canvas extras routes (Task C). Mounted in app.ts as:
 *   app.use("/api/staff", staffCanvasExtraRoutes)
 *   app.use("/api/student", studentCanvasExtraRoutes)
 *
 * Literal segments (reorder, contacts, links) are registered before
 * the :id patterns they could otherwise be captured by.
 */

export const staffCanvasExtraRoutes = Router();
staffCanvasExtraRoutes.use(authenticate, requireRole("staff", "admin"));

/* Learning outcomes / mastery */
staffCanvasExtraRoutes.get("/outcomes", getStaffOutcomesHandler);
staffCanvasExtraRoutes.post("/outcomes/links", createOutcomeLinkHandler);
staffCanvasExtraRoutes.delete("/outcomes/links/:id", deleteOutcomeLinkHandler);

/* Course modules */
staffCanvasExtraRoutes.get("/modules", listStaffModulesHandler);
staffCanvasExtraRoutes.post("/modules", createModuleHandler);
staffCanvasExtraRoutes.post("/modules/reorder", reorderModulesHandler);
staffCanvasExtraRoutes.patch("/modules/:id", updateModuleHandler);
staffCanvasExtraRoutes.delete("/modules/:id", deleteModuleHandler);
staffCanvasExtraRoutes.post("/modules/:id/items", addModuleItemHandler);
staffCanvasExtraRoutes.post(
  "/modules/:id/items/reorder",
  reorderModuleItemsHandler
);
staffCanvasExtraRoutes.patch(
  "/modules/:id/items/:itemId",
  updateModuleItemHandler
);
staffCanvasExtraRoutes.delete(
  "/modules/:id/items/:itemId",
  deleteModuleItemHandler
);

/* Inbox */
staffCanvasExtraRoutes.get("/inbox", listInboxThreadsHandler);
staffCanvasExtraRoutes.get("/inbox/contacts", listInboxContactsHandler);
staffCanvasExtraRoutes.post("/inbox", createInboxThreadHandler);
staffCanvasExtraRoutes.get("/inbox/:id", getInboxThreadHandler);
staffCanvasExtraRoutes.post("/inbox/:id/messages", replyToInboxThreadHandler);
staffCanvasExtraRoutes.post("/inbox/:id/read", markInboxThreadReadHandler);

export const studentCanvasExtraRoutes = Router();
studentCanvasExtraRoutes.use(authenticate, requireRole("student"));

studentCanvasExtraRoutes.get("/outcomes", getStudentOutcomesHandler);

studentCanvasExtraRoutes.get("/modules", listStudentModulesHandler);
studentCanvasExtraRoutes.post(
  "/modules/items/:itemId/completion",
  setModuleItemCompletionHandler
);

studentCanvasExtraRoutes.get("/inbox", listInboxThreadsHandler);
studentCanvasExtraRoutes.get("/inbox/contacts", listInboxContactsHandler);
studentCanvasExtraRoutes.post("/inbox", createInboxThreadHandler);
studentCanvasExtraRoutes.get("/inbox/:id", getInboxThreadHandler);
studentCanvasExtraRoutes.post(
  "/inbox/:id/messages",
  replyToInboxThreadHandler
);
studentCanvasExtraRoutes.post("/inbox/:id/read", markInboxThreadReadHandler);
