import { API_BASE_URL } from "./api";
import { DemoRole, getDemoUser, isDemoActive } from "./demo";

/**
 * In-app notifications client.
 *
 * Demo Mode: clearly-labelled sample notifications per role, kept in memory
 * so mark-read / mark-all visibly work during the demo session. Nothing is
 * sent to a server.
 * Real mode: talks to GET/PATCH/POST /notifications on the backend with the
 * session cookie. Every call fails silently (empty list / false) so a down
 * backend can never crash the dashboard — the bell just shows nothing.
 */

export type NotificationType =
  | "assignment_deadline"
  | "quiz_assigned"
  | "online_class_scheduled"
  | "question_paper_approved"
  | "account_approved"
  | "general";

export interface AppNotification {
  id: string;
  type: NotificationType;
  title: string;
  body: string | null;
  link: string | null;
  isRead: boolean;
  createdAt: string;
}

export interface NotificationsResult {
  notifications: AppNotification[];
  unreadCount: number;
}

const EMPTY: NotificationsResult = { notifications: [], unreadCount: 0 };

/* ------------------------------------------------------------------ */
/* Demo samples (per role)                                             */
/* ------------------------------------------------------------------ */

function minutesAgo(minutes: number): string {
  return new Date(Date.now() - minutes * 60_000).toISOString();
}

function demoSamples(role: DemoRole): AppNotification[] {
  if (role === "student") {
    return [
      {
        id: "demo-notif-student-deadline",
        type: "assignment_deadline",
        title: "Assignment due in 24 hours",
        body: "Reminder (Demo): your class assignment deadline is approaching. Open the assignment to review the instructions and submit your work on time.",
        link: "/student/assignments/demo-ca-dv-dashboard",
        isRead: false,
        createdAt: minutesAgo(20),
      },
      {
        id: "demo-notif-student-1",
        type: "quiz_assigned",
        title: "New quiz assigned (Demo)",
        body: "Deep Learning (AD3501) — Unit 3 Recurrent Neural Networks quiz is now open. Attempt it before the deadline.",
        link: "/student/quizzes",
        isRead: false,
        createdAt: minutesAgo(35),
      },
      {
        id: "demo-notif-student-2",
        type: "online_class_scheduled",
        title: "Online class scheduled (Demo)",
        body: "Data Structures revision class is scheduled for tomorrow. Join link is on the Online Classes page.",
        link: "/student/online-classes",
        isRead: false,
        createdAt: minutesAgo(180),
      },
      {
        id: "demo-notif-student-3",
        type: "general",
        title: "Welcome to EduGen AI (Demo)",
        body: "This is sample demo data. Real notifications appear here when your faculty assign quizzes and classes.",
        link: "/student/dashboard",
        isRead: true,
        createdAt: minutesAgo(60 * 26),
      },
    ];
  }
  if (role === "staff") {
    return [
      {
        id: "demo-notif-staff-1",
        type: "question_paper_approved",
        title: "Question paper approved (Demo)",
        body: "Your Internal Test I question paper was approved and is ready to download.",
        link: "/staff/question-papers",
        isRead: false,
        createdAt: minutesAgo(50),
      },
      {
        id: "demo-notif-staff-2",
        type: "general",
        title: "Quiz results ready (Demo)",
        body: "Students have started attempting your published quiz. Results are on the Quizzes page.",
        link: "/staff/quizzes",
        isRead: false,
        createdAt: minutesAgo(240),
      },
      {
        id: "demo-notif-staff-3",
        type: "account_approved",
        title: "Account approved (Demo)",
        body: "Your faculty account is active. This is sample demo data.",
        link: "/staff/dashboard",
        isRead: true,
        createdAt: minutesAgo(60 * 30),
      },
    ];
  }
  return [
    {
      id: "demo-notif-admin-1",
      type: "general",
      title: "New accounts to review (Demo)",
      body: "Sample demo data — newly registered users appear on the Users page for activation.",
      link: "/admin/users",
      isRead: false,
      createdAt: minutesAgo(45),
    },
    {
      id: "demo-notif-admin-2",
      type: "question_paper_approved",
      title: "Question paper approved (Demo)",
      body: "A faculty question paper was approved this week.",
      link: "/admin/dashboard",
      isRead: false,
      createdAt: minutesAgo(60 * 5),
    },
    {
      id: "demo-notif-admin-3",
      type: "general",
      title: "Welcome to EduGen AI (Demo)",
      body: "This is sample demo data. Real institution notifications appear here.",
      link: "/admin/dashboard",
      isRead: true,
      createdAt: minutesAgo(60 * 28),
    },
  ];
}

// In-memory demo state so mark-read persists for the page session.
let demoState: { role: DemoRole; items: AppNotification[] } | null = null;

function demoItems(): AppNotification[] {
  const role = getDemoUser()?.role ?? "student";
  if (!demoState || demoState.role !== role) {
    demoState = { role, items: demoSamples(role) };
  }
  return demoState.items;
}

/* ------------------------------------------------------------------ */
/* API (silent-fail)                                                   */
/* ------------------------------------------------------------------ */

export async function fetchNotifications(
  page = 1,
  limit = 20
): Promise<NotificationsResult> {
  if (isDemoActive()) {
    const items = demoItems();
    return {
      notifications: items.map((item) => ({ ...item })),
      unreadCount: items.filter((item) => !item.isRead).length,
    };
  }
  try {
    const response = await fetch(
      `${API_BASE_URL}/notifications?page=${page}&limit=${limit}`,
      { credentials: "include", cache: "no-store" }
    );
    if (!response.ok) return EMPTY;
    const data = (await response.json().catch(() => null)) as {
      notifications?: AppNotification[];
      unreadCount?: number;
    } | null;
    if (!data || !Array.isArray(data.notifications)) return EMPTY;
    return {
      notifications: data.notifications,
      unreadCount:
        typeof data.unreadCount === "number"
          ? data.unreadCount
          : data.notifications.filter((item) => !item.isRead).length,
    };
  } catch {
    return EMPTY;
  }
}

export async function markNotificationRead(id: string): Promise<boolean> {
  if (isDemoActive()) {
    const item = demoItems().find((entry) => entry.id === id);
    if (item) item.isRead = true;
    return Boolean(item);
  }
  try {
    const response = await fetch(
      `${API_BASE_URL}/notifications/${encodeURIComponent(id)}/read`,
      { method: "PATCH", credentials: "include", cache: "no-store" }
    );
    return response.ok;
  } catch {
    return false;
  }
}

export async function markAllNotificationsRead(): Promise<boolean> {
  if (isDemoActive()) {
    for (const item of demoItems()) item.isRead = true;
    return true;
  }
  try {
    const response = await fetch(`${API_BASE_URL}/notifications/read-all`, {
      method: "POST",
      credentials: "include",
      cache: "no-store",
    });
    return response.ok;
  } catch {
    return false;
  }
}
