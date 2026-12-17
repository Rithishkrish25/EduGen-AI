import { NextFunction, Request, Response } from "express";
import {
  BulkAccountRowInput,
  BulkRole,
  MAX_BULK_ROWS,
  changeOwnPassword,
  createBulkAccounts,
  parseCsvAccounts,
} from "../services/bulkAccounts.service";

/**
 * POST /api/admin/bulk-accounts   (admin only — mounted in admin.routes.ts)
 *
 * Body (either form):
 *   { rows: [{ fullName, email, role?, departmentId? | department?,
 *              registerNumber?, employeeId?, year?, semester? }, ...],
 *     defaultRole?: "student" | "staff" }
 *   { csv: "fullName,email,department,registerNumber,year,semester\n...",
 *     defaultRole?: "student" | "staff" }
 *
 * Response: { success, summary: { total, created, skipped, invalid },
 *             results: [{ row, status, fullName, email, role,
 *                         temporaryPassword? (created only, shown ONCE),
 *                         userId?, reason? }] }
 */
export async function postBulkAccountsHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const body = (req.body ?? {}) as {
      rows?: unknown;
      csv?: unknown;
      defaultRole?: unknown;
      role?: unknown;
    };

    const defaultRoleRaw = body.defaultRole ?? body.role;
    const defaultRole: BulkRole | null =
      defaultRoleRaw === "student" || defaultRoleRaw === "staff"
        ? defaultRoleRaw
        : null;
    if (defaultRoleRaw !== undefined && defaultRoleRaw !== null && !defaultRole) {
      res.status(400).json({
        success: false,
        message: 'defaultRole must be "student" or "staff"',
      });
      return;
    }

    let rows: BulkAccountRowInput[];
    if (typeof body.csv === "string" && body.csv.trim()) {
      if (body.csv.length > 1_000_000) {
        res.status(413).json({
          success: false,
          message: "CSV is too large (1 MB limit)",
        });
        return;
      }
      rows = parseCsvAccounts(body.csv);
    } else if (Array.isArray(body.rows)) {
      rows = body.rows as BulkAccountRowInput[];
    } else {
      res.status(400).json({
        success: false,
        message: "Provide either rows[] or csv text",
      });
      return;
    }

    if (rows.length === 0) {
      res.status(400).json({
        success: false,
        message: "No account rows found to create",
      });
      return;
    }
    if (rows.length > MAX_BULK_ROWS) {
      res.status(400).json({
        success: false,
        message: `Too many rows: ${rows.length}. Maximum ${MAX_BULK_ROWS} per batch.`,
      });
      return;
    }

    const summary = await createBulkAccounts(rows, defaultRole);

    // Temporary passwords travel only in this response body — never logged.
    res.status(summary.created > 0 ? 201 : 200).json({
      success: true,
      summary: {
        total: summary.total,
        created: summary.created,
        skipped: summary.skipped,
        invalid: summary.invalid,
      },
      results: summary.results,
    });
  } catch (error) {
    next(error);
  }
}

/**
 * POST /api/auth/change-password   (any signed-in user)
 *
 * COORDINATOR MOUNT NEEDED: this handler is intentionally NOT mounted in
 * admin.routes.ts (wrong namespace — students/staff must reach it too).
 * Mount it in auth.routes.ts behind `authenticate`, e.g.:
 *   import { postChangePasswordHandler } from "../controllers/bulkAccounts.controller";
 *   router.post("/change-password", authenticate, postChangePasswordHandler);
 * The frontend page at /change-password already calls this path.
 *
 * Body: { currentPassword, newPassword }
 * Response: { success: true, message, mustChangePassword: false }
 */
export async function postChangePasswordHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    if (!req.user) {
      res.status(401).json({ success: false, message: "Not authenticated" });
      return;
    }

    const { currentPassword, newPassword } = (req.body ?? {}) as {
      currentPassword?: unknown;
      newPassword?: unknown;
    };

    if (typeof currentPassword !== "string" || !currentPassword) {
      res.status(400).json({
        success: false,
        message: "Current password is required",
      });
      return;
    }
    if (typeof newPassword !== "string" || newPassword.length < 8) {
      res.status(400).json({
        success: false,
        message: "New password must be at least 8 characters",
      });
      return;
    }
    if (newPassword.length > 128) {
      res.status(400).json({
        success: false,
        message: "New password is too long",
      });
      return;
    }

    const outcome = await changeOwnPassword(
      req.user.id,
      currentPassword,
      newPassword
    );
    if (!outcome.ok) {
      res
        .status(outcome.status)
        .json({ success: false, message: outcome.message });
      return;
    }

    res.json({
      success: true,
      message: "Password changed successfully",
      mustChangePassword: false,
    });
  } catch (error) {
    next(error);
  }
}
