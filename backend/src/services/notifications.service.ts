import { pool } from "../config/database";
import { UserRole } from "../types";

/**
 * In-app notifications.
 *
 * Other modules create notifications through notifyUser / notifyUsers /
 * notifyRole / notifyStudentsForSubject. These helpers NEVER throw: a
 * notification failure must not fail the quiz publish / class schedule /
 * approval that triggered it. Failures are logged and reported via the
 * return value (null / 0), so callers can simply `await` them.
 *
 * Requires database/021_notifications.sql to be applied.
 */

export type NotificationType =
  | "quiz_assigned"
  | "online_class_scheduled"
  | "question_paper_approved"
  | "account_approved"
  | "general";

export const NOTIFICATION_TYPES: NotificationType[] = [
  "quiz_assigned",
  "online_class_scheduled",
  "question_paper_approved",
  "account_approved",
  "general",
];

export interface NotifyInput {
  type: NotificationType;
  title: string;
  body?: string | null;
  /** Internal app path only, e.g. "/student/quizzes/<id>". */
  link?: string | null;
}

export interface AppNotification {
  id: string;
  userId: string;
  type: NotificationType;
  title: string;
  body: string | null;
  link: string | null;
  isRead: boolean;
  createdAt: string;
}

interface NotificationRow {
  id: string;
  user_id: string;
  type: NotificationType;
  title: string;
  body: string | null;
  link: string | null;
  is_read: boolean;
  created_at: string;
}

const COLUMNS = "id, user_id, type, title, body, link, is_read, created_at";

function toNotification(row: NotificationRow): AppNotification {
  return {
    id: row.id,
    userId: row.user_id,
    type: row.type,
    title: row.title,
    body: row.body,
    link: row.link,
    isRead: row.is_read,
    createdAt: row.created_at,
  };
}

/** Only internal paths are stored — never an external/open-redirect URL. */
function safeLink(link: string | null | undefined): string | null {
  if (!link) return null;
  const trimmed = link.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return null;
  return trimmed.slice(0, 500);
}

function normalize(input: NotifyInput): Required<NotifyInput> | null {
  const title = input.title?.trim();
  if (!title || !NOTIFICATION_TYPES.includes(input.type)) return null;
  return {
    type: input.type,
    title: title.slice(0, 255),
    body: input.body?.trim() ? input.body.trim().slice(0, 2000) : null,
    link: safeLink(input.link),
  };
}

/* ------------------------------------------------------------------ */
/* Email / WhatsApp — env-gated stubs, honest no-ops                   */
/* ------------------------------------------------------------------ */

export interface ExternalDeliveryResult {
  sent: boolean;
  reason: "not_configured" | "not_implemented";
}

/**
 * Email delivery stub. No mail transport is bundled (₹0, no new deps), so
 * this never sends and never pretends to. When SMTP_HOST / SMTP_USER /
 * SMTP_PASS / SMTP_FROM are configured AND a transport is wired in here,
 * this is the single place to implement it.
 */
export async function sendEmailNotification(
  _userId: string,
  _input: NotifyInput
): Promise<ExternalDeliveryResult> {
  const configured = Boolean(
    process.env.SMTP_HOST &&
      process.env.SMTP_USER &&
      process.env.SMTP_PASS &&
      process.env.SMTP_FROM
  );
  if (!configured) return { sent: false, reason: "not_configured" };
  console.warn(
    "[notifications] SMTP_* is set but no mail transport is implemented yet; email not sent."
  );
  return { sent: false, reason: "not_implemented" };
}

/**
 * WhatsApp delivery stub. Same contract as email: no-op until
 * WHATSAPP_API_TOKEN / WHATSAPP_PHONE_NUMBER_ID are configured and a real
 * provider call is implemented here. (Users also have no phone column yet.)
 */
export async function sendWhatsAppNotification(
  _userId: string,
  _input: NotifyInput
): Promise<ExternalDeliveryResult> {
  const configured = Boolean(
    process.env.WHATSAPP_API_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID
  );
  if (!configured) return { sent: false, reason: "not_configured" };
  console.warn(
    "[notifications] WHATSAPP_* is set but no WhatsApp provider is implemented yet; message not sent."
  );
  return { sent: false, reason: "not_implemented" };
}

function fireExternalStubs(userIds: string[], input: NotifyInput): void {
  // Fire-and-forget; stubs are no-ops today and must never block callers.
  for (const userId of userIds) {
    void sendEmailNotification(userId, input).catch(() => undefined);
    void sendWhatsAppNotification(userId, input).catch(() => undefined);
  }
}

/* ------------------------------------------------------------------ */
/* Create                                                              */
/* ------------------------------------------------------------------ */

/** Notify one user. Returns the created notification, or null on failure. */
export async function notifyUser(
  userId: string,
  input: NotifyInput
): Promise<AppNotification | null> {
  const data = normalize(input);
  if (!data || !userId) return null;
  try {
    const result = await pool.query<NotificationRow>(
      `INSERT INTO notifications (user_id, type, title, body, link)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING ${COLUMNS}`,
      [userId, data.type, data.title, data.body, data.link]
    );
    fireExternalStubs([userId], data);
    return result.rows[0] ? toNotification(result.rows[0]) : null;
  } catch (error) {
    console.error("[notifications] notifyUser failed:", error);
    return null;
  }
}

/** Notify many users in one insert. Returns how many rows were created. */
export async function notifyUsers(
  userIds: string[],
  input: NotifyInput
): Promise<number> {
  const data = normalize(input);
  const unique = [...new Set(userIds.filter(Boolean))];
  if (!data || unique.length === 0) return 0;
  try {
    const result = await pool.query(
      `INSERT INTO notifications (user_id, type, title, body, link)
       SELECT u.id, $2, $3, $4, $5
       FROM users u
       WHERE u.id = ANY($1::uuid[]) AND u.is_active = TRUE`,
      [unique, data.type, data.title, data.body, data.link]
    );
    fireExternalStubs(unique, data);
    return result.rowCount ?? 0;
  } catch (error) {
    console.error("[notifications] notifyUsers failed:", error);
    return 0;
  }
}

/**
 * Notify every active user with a role, optionally narrowed to a
 * department name and/or semester (how students are matched elsewhere).
 */
export async function notifyRole(
  role: UserRole,
  input: NotifyInput,
  filter: { department?: string; semester?: number } = {}
): Promise<number> {
  const data = normalize(input);
  if (!data) return 0;
  try {
    const result = await pool.query<{ id: string }>(
      `INSERT INTO notifications (user_id, type, title, body, link)
       SELECT u.id, $2, $3, $4, $5
       FROM users u
       WHERE u.role = $1 AND u.is_active = TRUE
         AND ($6::text IS NULL OR LOWER(u.department) = LOWER($6))
         AND ($7::int IS NULL OR u.semester = $7)
       RETURNING user_id AS id`,
      [
        role,
        data.type,
        data.title,
        data.body,
        data.link,
        filter.department ?? null,
        filter.semester ?? null,
      ]
    );
    fireExternalStubs(
      result.rows.map((row: { id: string }) => row.id),
      data
    );
    return result.rowCount ?? 0;
  } catch (error) {
    console.error("[notifications] notifyRole failed:", error);
    return 0;
  }
}

/**
 * Notify the students eligible for a subject (department + semester match,
 * the same eligibility rule quiz/online-class listing uses). This is the
 * right helper for "quiz published" and "online class scheduled".
 */
export async function notifyStudentsForSubject(
  subjectId: string,
  input: NotifyInput
): Promise<number> {
  const data = normalize(input);
  if (!data || !subjectId) return 0;
  try {
    const result = await pool.query<{ id: string }>(
      `INSERT INTO notifications (user_id, type, title, body, link)
       SELECT u.id, $2, $3, $4, $5
       FROM users u
       JOIN subjects sub ON sub.id = $1
       JOIN departments d ON d.id = sub.department_id
       JOIN semesters sem ON sem.id = sub.semester_id
       WHERE u.role = 'student' AND u.is_active = TRUE
         AND LOWER(u.department) = LOWER(d.name)
         AND u.semester = sem.semester_number
       RETURNING user_id AS id`,
      [subjectId, data.type, data.title, data.body, data.link]
    );
    fireExternalStubs(
      result.rows.map((row: { id: string }) => row.id),
      data
    );
    return result.rowCount ?? 0;
  } catch (error) {
    console.error("[notifications] notifyStudentsForSubject failed:", error);
    return 0;
  }
}

/* ------------------------------------------------------------------ */
/* Read                                                                */
/* ------------------------------------------------------------------ */

export interface NotificationPage {
  items: AppNotification[];
  total: number;
  unreadCount: number;
}

export async function listNotifications(
  userId: string,
  page: number,
  limit: number,
  unreadOnly = false
): Promise<NotificationPage> {
  const offset = (page - 1) * limit;
  const [itemsResult, countResult] = await Promise.all([
    pool.query<NotificationRow>(
      `SELECT ${COLUMNS} FROM notifications
       WHERE user_id = $1 AND ($4::boolean = FALSE OR is_read = FALSE)
       ORDER BY created_at DESC, id DESC
       LIMIT $2 OFFSET $3`,
      [userId, limit, offset, unreadOnly]
    ),
    pool.query<{ total: string; unread: string }>(
      `SELECT COUNT(*)::text AS total,
              COUNT(*) FILTER (WHERE is_read = FALSE)::text AS unread
       FROM notifications
       WHERE user_id = $1 AND ($2::boolean = FALSE OR is_read = FALSE)`,
      [userId, unreadOnly]
    ),
  ]);
  // unreadCount is always the user's full unread count (badge), even when
  // the list itself is filtered; recompute cheaply only in that case.
  let unreadCount = Number(countResult.rows[0]?.unread ?? 0);
  if (unreadOnly) {
    const unreadResult = await pool.query<{ unread: string }>(
      `SELECT COUNT(*)::text AS unread FROM notifications
       WHERE user_id = $1 AND is_read = FALSE`,
      [userId]
    );
    unreadCount = Number(unreadResult.rows[0]?.unread ?? 0);
  }
  return {
    items: itemsResult.rows.map(toNotification),
    total: Number(countResult.rows[0]?.total ?? 0),
    unreadCount,
  };
}

/** Mark one of the user's own notifications read. False if not found/owned. */
export async function markNotificationRead(
  userId: string,
  notificationId: string
): Promise<boolean> {
  const result = await pool.query(
    `UPDATE notifications SET is_read = TRUE
     WHERE id = $1 AND user_id = $2`,
    [notificationId, userId]
  );
  return (result.rowCount ?? 0) > 0;
}

/** Mark all of the user's unread notifications read. Returns the count. */
export async function markAllNotificationsRead(
  userId: string
): Promise<number> {
  const result = await pool.query(
    `UPDATE notifications SET is_read = TRUE
     WHERE user_id = $1 AND is_read = FALSE`,
    [userId]
  );
  return result.rowCount ?? 0;
}
