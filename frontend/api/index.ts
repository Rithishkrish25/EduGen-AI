/**
 * Vercel serverless entry point for the Express backend, in the SAME
 * Vercel project as the Next.js frontend (project Root Directory =
 * frontend/). frontend/vercel.json rewrites /api/(.*) to this
 * function, so the browser calls same-origin /api/... and
 * NEXT_PUBLIC_API_BASE_URL should be set to "/api".
 *
 * The deploy payload must include the sibling backend/ directory
 * (git deploy from the repo root with Root Directory = frontend and
 * "include files outside the Root Directory" enabled, or an upload
 * containing both frontend/ and backend/). backend dependencies are
 * installed by the installCommand in frontend/vercel.json.
 *
 * Local development does not use this file: run the backend with
 * `npm run dev` in backend/ and the frontend with `npm run dev` in
 * frontend/ as before.
 */
import app from "../../backend/src/app";

export default app;

// AI generation / document processing can take a while; 60s is the
// Vercel Hobby maximum. Keep in sync with frontend/vercel.json.
export const config = {
  maxDuration: 60,
};
