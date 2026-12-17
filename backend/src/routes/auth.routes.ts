import { Router } from "express";
import {
  getMe,
  getSetupStatus,
  postSetupAdmin,
  getRegistrationOptions,
  postForgotPassword,
  postLogin,
  postLogout,
  postRegisterStaff,
  postRegisterStudent,
  postResendVerification,
  postResetPassword,
  postVerifyEmail,
} from "../controllers/auth.controller";
// Bulk-accounts worker: change-own-password handler (clears
// must_change_password). Mounted here because every role needs it;
// see the coordinator note in bulkAccounts.controller.ts.
import { postChangePasswordHandler } from "../controllers/bulkAccounts.controller";
import { authenticate } from "../middleware/auth.middleware";
import {
  forgotPasswordIpRateLimit,
  forgotPasswordRateLimit,
  loginIpRateLimit,
  loginRateLimit,
  registerIpRateLimit,
  registerRateLimit,
  resetPasswordRateLimit,
  setupAdminIpRateLimit,
  setupAdminRateLimit,
  setupStatusRateLimit,
  verificationRateLimit,
} from "../middleware/rateLimit";

const router = Router();

router.get("/registration-options", getRegistrationOptions);

// First-admin setup for a fresh deployment (409 once an admin exists).
router.get("/setup-status", setupStatusRateLimit, getSetupStatus);
router.post(
  "/setup-admin",
  setupAdminIpRateLimit,
  setupAdminRateLimit,
  postSetupAdmin
);
router.post(
  "/register/student",
  registerIpRateLimit,
  registerRateLimit,
  postRegisterStudent
);
router.post(
  "/register/staff",
  registerIpRateLimit,
  registerRateLimit,
  postRegisterStaff
);
router.post("/login", loginIpRateLimit, loginRateLimit, postLogin);
router.post("/logout", postLogout);
router.get("/me", authenticate, getMe);

// Password reset (no user enumeration; token only ever sent by email).
router.post(
  "/forgot-password",
  forgotPasswordIpRateLimit,
  forgotPasswordRateLimit,
  postForgotPassword
);
router.post("/reset-password", resetPasswordRateLimit, postResetPassword);

// Email verification scaffolding (never blocks login).
router.post("/verify-email", resetPasswordRateLimit, postVerifyEmail);
router.post(
  "/resend-verification",
  forgotPasswordIpRateLimit,
  verificationRateLimit,
  postResendVerification
);

// Signed-in password change (must-change-password flow).
router.post(
  "/change-password",
  resetPasswordRateLimit,
  authenticate,
  postChangePasswordHandler
);

export default router;
