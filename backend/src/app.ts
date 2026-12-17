import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import { env } from "./config/env";
import { errorMiddleware } from "./middleware/error.middleware";
import adminRoutes from "./routes/admin.routes";
import authRoutes from "./routes/auth.routes";
import dashboardRoutes from "./routes/dashboard.routes";
import documentsRoutes from "./routes/documents.routes";
import healthRoutes from "./routes/health.routes";
import ollamaRoutes from "./routes/ollama.routes";
import ragRoutes from "./routes/rag.routes";
import assignmentRoutes from "./routes/assignment.routes";
import {
  staffClassAssignmentRoutes,
  studentClassAssignmentRoutes,
} from "./routes/classAssignment.routes";
import {
  staffCanvasBundleRoutes,
  studentCanvasBundleRoutes,
} from "./routes/canvasBundle.routes";
import {
  staffPhase2LmsRoutes,
  studentPhase2LmsRoutes,
} from "./routes/phase2Lms.routes";
import {
  staffPeerGroupRoutes,
  studentPeerGroupRoutes,
} from "./routes/peerGroup.routes";
import {
  staffCanvasExtraRoutes,
  studentCanvasExtraRoutes,
} from "./routes/canvasExtra.routes";
import staffRoutes from "./routes/staff.routes";
import studentRoutes from "./routes/student.routes";
import notificationsRoutes from "./routes/notifications.routes";
import { securityHeaders } from "./middleware/securityHeaders";
import { globalApiRateLimit } from "./middleware/rateLimit";

/**
 * Express app shared by:
 * - local / long-lived server: backend/src/server.ts (`npm run dev`)
 * - Vercel serverless function: frontend/api/index.ts (same project)
 * Importing this module must not require AI, Blob, SMTP or a live
 * database — only DATABASE_URL, JWT_SECRET and FRONTEND_URL.
 */
const app = express();

// Behind Vercel's proxy: trust X-Forwarded-* for protocol/IP.
app.set("trust proxy", 1);
app.disable("x-powered-by");

app.use(
  cors({
    // FRONTEND_URL may list several comma-separated origins; the
    // deployment's own Vercel origins are added in config/env.ts.
    // Requests without an Origin header (curl, health checks,
    // same-origin server calls) are allowed.
    origin: (origin, callback) => {
      if (!origin || env.frontendUrls.includes(origin)) {
        callback(null, true);
        return;
      }
      // Deny by omitting CORS headers (browser blocks the response)
      // rather than erroring the request.
      callback(null, false);
    },
    credentials: true,
  })
);
app.use(securityHeaders());
app.use(express.json({ limit: "5mb" }));
app.use(cookieParser());

app.get("/", (_req, res) => {
  res.json({
    success: true,
    message: "EduGen AI API",
    health: "/api/health",
  });
});

// --- API routers -----------------------------------------------------
app.use("/api", globalApiRateLimit);
app.use("/api", healthRoutes);
app.use("/api", ollamaRoutes);
app.use("/api/auth", authRoutes);
app.use("/api", dashboardRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/staff", staffRoutes);
app.use("/api/staff", assignmentRoutes);
// Canvas bundle first: its literal
// POST /class-assignments/reminders/run must win over :id patterns.
app.use("/api/staff", staffCanvasBundleRoutes);
app.use("/api/staff", staffClassAssignmentRoutes);
app.use("/api/staff", staffPhase2LmsRoutes);
// Peer review + group assignments (migration 028 peer/group;
// deploy-before-migration safe — see peerGroup.service).
app.use("/api/staff", staffPeerGroupRoutes);
app.use("/api/staff", staffCanvasExtraRoutes);
app.use("/api/student", studentRoutes);
app.use("/api/student", studentCanvasBundleRoutes);
app.use("/api/student", studentClassAssignmentRoutes);
app.use("/api/student", studentPhase2LmsRoutes);
app.use("/api/student", studentPeerGroupRoutes);
app.use("/api/student", studentCanvasExtraRoutes);
app.use("/api/documents", documentsRoutes);
app.use("/api/rag", ragRoutes);
app.use("/api/notifications", notificationsRoutes);
// ---------------------------------------------------------------------

app.use("/api", (_req, res) => {
  res.status(404).json({ success: false, message: "API route not found" });
});

app.use(errorMiddleware);

export default app;
