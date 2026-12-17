import app from "./app";
import { env } from "./config/env";
import { getAiProviderStatuses } from "./services/aiProvider.service";
import { getStorageMode } from "./services/storage.service";

/**
 * Local / long-lived entry point (`npm run dev`, `npm start`).
 * On Vercel the same Express app is served by frontend/api/index.ts
 * as a serverless function instead — this file is not used there.
 */
app.listen(env.port, "0.0.0.0", () => {
  console.log(`EduGen AI backend running on port ${env.port}`);
  // Router order + configured flags only — never keys/tokens.
  const aiProviders = getAiProviderStatuses()
    .map((status) => `${status.provider}${status.configured ? "" : " (off)"}`)
    .join(" -> ");
  console.log(
    `AI provider mode: ${env.aiProvider}; router: ${aiProviders}; ` +
      `storage: ${getStorageMode()}`
  );
});
