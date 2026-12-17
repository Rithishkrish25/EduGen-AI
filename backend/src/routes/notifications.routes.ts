import { Router } from "express";
import {
  listNotificationsHandler,
  markAllNotificationsReadHandler,
  markNotificationReadHandler,
} from "../controllers/notifications.controller";
import { authenticate } from "../middleware/auth.middleware";

const router = Router();

// All notification endpoints require a signed-in user (any role) and only
// ever expose that user's own notifications.
// Coordinator mounts this in app.ts:
//   app.use("/api/notifications", notificationsRoutes);
router.use(authenticate);

router.get("/", listNotificationsHandler);
router.post("/read-all", markAllNotificationsReadHandler);
router.patch("/:id/read", markNotificationReadHandler);

export default router;
