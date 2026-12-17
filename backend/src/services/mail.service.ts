/**
 * mail.service.ts — optional SMTP delivery for account emails
 * (password reset + email verification).
 *
 * ₹0 / no-new-dependency contract:
 * - `nodemailer` is NOT a project dependency today. It is loaded lazily via
 *   a variable-specifier dynamic import, so the backend compiles and runs
 *   without it. If the coordinator later adds nodemailer AND sets the
 *   SMTP_* env vars, real delivery starts working with no code change.
 * - When SMTP is not configured (or nodemailer is absent) every send
 *   returns an honest `{ delivered: false, reason }`. Nothing is logged —
 *   in particular the reset/verification link and token are NEVER written
 *   to logs and NEVER returned in an API response, in any environment.
 * - Callers must treat delivery as best-effort and keep their public
 *   response identical whether or not mail was sent (no user enumeration).
 *
 * Environment variables (all optional):
 *   SMTP_HOST    e.g. smtp.gmail.com / smtp-relay.brevo.com
 *   SMTP_PORT    default 587 (465 implies implicit TLS)
 *   SMTP_SECURE  "true" for implicit TLS; default: true only on port 465
 *   SMTP_USER    SMTP username (omit for unauthenticated relays)
 *   SMTP_PASS    SMTP password / app password — secret, env only
 *   SMTP_FROM    From header, e.g. "EduGen AI <no-reply@example.edu>"
 *                (defaults to SMTP_USER)
 */

export type MailDeliveryResult =
  | { delivered: true }
  | {
      delivered: false;
      reason: "smtp_not_configured" | "smtp_transport_unavailable" | "send_failed";
    };

interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  user?: string;
  pass?: string;
  from: string;
}

function readSmtpConfig(): SmtpConfig | null {
  const host = process.env.SMTP_HOST?.trim();
  if (!host) {
    return null;
  }
  const port = Number(process.env.SMTP_PORT ?? 587);
  const secure =
    process.env.SMTP_SECURE !== undefined
      ? process.env.SMTP_SECURE.trim().toLowerCase() === "true"
      : port === 465;
  const user = process.env.SMTP_USER?.trim() || undefined;
  const pass = process.env.SMTP_PASS || undefined;
  const from = process.env.SMTP_FROM?.trim() || user || "no-reply@localhost";
  return {
    host,
    port: Number.isFinite(port) && port > 0 ? port : 587,
    secure,
    user,
    pass,
    from,
  };
}

/** True when SMTP_HOST is set. Does not guarantee nodemailer is installed. */
export function isMailConfigured(): boolean {
  return readSmtpConfig() !== null;
}

/* Minimal structural type for the optional nodemailer dependency. */
interface MailTransporter {
  sendMail(message: {
    from: string;
    to: string;
    subject: string;
    text: string;
    html: string;
  }): Promise<unknown>;
}

interface NodemailerModule {
  createTransport(options: Record<string, unknown>): MailTransporter;
  default?: NodemailerModule;
}

let transporterPromise: Promise<MailTransporter | null> | null = null;

async function getTransporter(
  config: SmtpConfig
): Promise<MailTransporter | null> {
  if (!transporterPromise) {
    transporterPromise = (async () => {
      try {
        // Variable specifier: TypeScript must not try to resolve an
        // optional dependency that is not installed.
        const moduleName = "nodemailer";
        const loaded = (await import(moduleName)) as NodemailerModule;
        const nodemailer = loaded.default ?? loaded;
        return nodemailer.createTransport({
          host: config.host,
          port: config.port,
          secure: config.secure,
          auth:
            config.user && config.pass
              ? { user: config.user, pass: config.pass }
              : undefined,
          connectionTimeout: 10_000,
          greetingTimeout: 10_000,
          socketTimeout: 20_000,
        });
      } catch {
        return null;
      }
    })();
  }
  return transporterPromise;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

interface AccountEmail {
  to: string;
  fullName: string;
  subject: string;
  intro: string;
  actionLabel: string;
  actionUrl: string;
  expiryNote: string;
  ignoreNote: string;
}

async function sendAccountEmail(
  email: AccountEmail
): Promise<MailDeliveryResult> {
  const config = readSmtpConfig();
  if (!config) {
    // Honest fallback: no log line (it would risk leaking the link),
    // no token in any response. The caller still answers generically.
    return { delivered: false, reason: "smtp_not_configured" };
  }

  const transporter = await getTransporter(config);
  if (!transporter) {
    return { delivered: false, reason: "smtp_transport_unavailable" };
  }

  const name = email.fullName.trim() || "there";
  const text = [
    `Hello ${name},`,
    "",
    email.intro,
    "",
    `${email.actionLabel}: ${email.actionUrl}`,
    "",
    email.expiryNote,
    email.ignoreNote,
    "",
    "— EduGen AI",
  ].join("\n");

  const html = [
    `<p>Hello ${escapeHtml(name)},</p>`,
    `<p>${escapeHtml(email.intro)}</p>`,
    `<p><a href="${escapeHtml(email.actionUrl)}">${escapeHtml(email.actionLabel)}</a></p>`,
    `<p>${escapeHtml(email.expiryNote)}<br>${escapeHtml(email.ignoreNote)}</p>`,
    `<p>— EduGen AI</p>`,
  ].join("\n");

  try {
    await transporter.sendMail({
      from: config.from,
      to: email.to,
      subject: email.subject,
      text,
      html,
    });
    return { delivered: true };
  } catch {
    // Deliberately detail-free: SMTP errors can echo credentials/URLs.
    return { delivered: false, reason: "send_failed" };
  }
}

export async function sendPasswordResetEmail(input: {
  to: string;
  fullName: string;
  resetUrl: string;
  expiresInMinutes: number;
}): Promise<MailDeliveryResult> {
  return sendAccountEmail({
    to: input.to,
    fullName: input.fullName,
    subject: "Reset your EduGen AI password",
    intro:
      "We received a request to reset the password for your EduGen AI account.",
    actionLabel: "Reset your password",
    actionUrl: input.resetUrl,
    expiryNote: `This link expires in ${input.expiresInMinutes} minutes and can be used only once.`,
    ignoreNote:
      "If you did not request this, you can safely ignore this email — your password will not change.",
  });
}

export async function sendVerificationEmail(input: {
  to: string;
  fullName: string;
  verifyUrl: string;
  expiresInHours: number;
}): Promise<MailDeliveryResult> {
  return sendAccountEmail({
    to: input.to,
    fullName: input.fullName,
    subject: "Verify your EduGen AI email",
    intro: "Please confirm this email address for your EduGen AI account.",
    actionLabel: "Verify your email",
    actionUrl: input.verifyUrl,
    expiryNote: `This link expires in ${input.expiresInHours} hours and can be used only once.`,
    ignoreNote:
      "If you did not create an EduGen AI account, you can safely ignore this email.",
  });
}
