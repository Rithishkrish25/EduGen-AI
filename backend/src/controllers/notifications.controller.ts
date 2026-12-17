import { NextFunction, Request, Response } from "express";
import {
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from "../services/notifications.service";
import { handleKnownError } from "../utils/errors";
import { parsePagination } from "../utils/pagination";
import { isUuid } from "../utils/validation";

/** GET /api/notifications?page=1&limit=20&unread=true — own notifications. */
export async function listNotificationsHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { page, limit } = parsePagination(req.query);
    const unreadOnly = req.query.unread === "true";
    const { items, total, unreadCount } = await listNotifications(
      req.user!.id,
      page,
      limit,
      unreadOnly
    );
    res.json({
      success: true,
      notifications: items,
      unreadCount,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    });
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

/** PATCH /api/notifications/:id/read — own notification only. */
export async function markNotificationReadHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { id } = req.params;
    if (!isUuid(id)) {
      res.status(400).json({ success: false, message: "Invalid notification id" });
      return;
    }
    const updated = await markNotificationRead(req.user!.id, id);
    if (!updated) {
      res.status(404).json({ success: false, message: "Notification not found" });
      return;
    }
    res.json({ success: true });
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

/** POST /api/notifications/read-all */
export async function markAllNotificationsReadHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const updated = await markAllNotificationsRead(req.user!.id);
    res.json({ success: true, updated, unreadCount: 0 });
  } catch (error) {
    handleKnownError(error, res, next);
  }
}
