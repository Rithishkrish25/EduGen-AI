/**
 * securityHeaders.ts — helmet-style response headers, zero dependencies.
 *
 * This is an API server (JSON + file downloads), not the Next.js frontend,
 * so the defaults are API-appropriate:
 * - CSP `default-src 'none'` — API responses should never load subresources
 *   or be framed. It is skipped for file-download/export paths so PDFs
 *   opened directly in a browser tab still render.
 * - No Cross-Origin-Embedder-Policy and a permissive
 *   Cross-Origin-Resource-Policy: the frontend lives on a different origin
 *   and must keep fetching this API. CORS (already configured in app.ts)
 *   remains the access control for credentialed requests.
 * - HSTS only in production, so local http:// development is unaffected.
 * - Auth responses get `Cache-Control: no-store`.
 *
 * Coordinator mount (backend/src/app.ts, before the routes):
 *   import { securityHeaders } from "./middleware/securityHeaders";
 *   app.use(securityHeaders());
 */

import { NextFunction, Request, RequestHandler, Response } from "express";

export interface SecurityHeadersOptions {
  /**
   * Content-Security-Policy value, or false to omit the header.
   * Default: "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
   */
  contentSecurityPolicy?: string | false;
  /** Send Strict-Transport-Security. Default: only when NODE_ENV=production. */
  hsts?: boolean;
}

const DEFAULT_CSP =
  "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

/** Paths whose responses are files a browser may render directly. */
function isFileDownloadPath(path: string): boolean {
  return (
    path.includes("/download") ||
    path.includes("/export/") ||
    /\.(pdf|docx|xlsx|zip)$/i.test(path)
  );
}

function isAuthPath(path: string): boolean {
  return path.startsWith("/api/auth") || path.startsWith("/auth");
}

export function securityHeaders(
  options: SecurityHeadersOptions = {}
): RequestHandler {
  const csp = options.contentSecurityPolicy ?? DEFAULT_CSP;
  const hsts = options.hsts ?? process.env.NODE_ENV === "production";

  return (req: Request, res: Response, next: NextFunction) => {
    res.removeHeader("X-Powered-By");

    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-DNS-Prefetch-Control", "off");
    res.setHeader("X-Download-Options", "noopen");
    res.setHeader("X-Permitted-Cross-Domain-Policies", "none");
    res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
    // The Next.js frontend is a different origin and fetches this API;
    // CORP must not block it. CORS still gates credentialed access.
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    res.setHeader(
      "Permissions-Policy",
      "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()"
    );

    if (csp !== false && !isFileDownloadPath(req.path)) {
      res.setHeader("Content-Security-Policy", csp);
    }

    if (hsts) {
      res.setHeader(
        "Strict-Transport-Security",
        "max-age=15552000; includeSubDomains"
      );
    }

    if (isAuthPath(req.path)) {
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("Pragma", "no-cache");
    }

    next();
  };
}

export default securityHeaders;
