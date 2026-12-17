# EduGen AI

Smart learning for students, smarter teaching for educators.

EduGen AI is a full-stack educational platform that generates academic content —
notes, question banks, quizzes and question papers — grounded in the actual
syllabus materials uploaded by staff.

**Live demo:** https://edu-gen-ai-cyan.vercel.app

> The frontend and the Express API run in one Vercel project
> (`frontend/api/index.ts` serves the backend as a serverless function),
> with PostgreSQL on Neon. AI generation uses Gemini when
> `GEMINI_API_KEY` is configured, or a local Ollama instance in
> development; without either, the app still runs and Ask AI falls back
> to keyword retrieval over approved materials.

## Highlights

- **Role-based access** for admin, staff and student users
- **Syllabus-grounded RAG** — document upload, text extraction, chunking,
  embeddings and question answering over uploaded subject materials
- **Student AI tools** — generated notes, important questions, an Ask AI doubt
  solver with history, and quizzes with server-side scoring
- **Question paper generator** — question bank with Course Outcome and Bloom's
  Taxonomy mapping, configurable templates, multi-set generation with duplicate
  avoidance, answer keys and a staff approval workflow
- **Admin tools** — user management, analytics dashboards, AI usage tracking
  with daily limits, and audit logs
- **PDF exports** for question papers, answer keys, notes and quiz results

## Tech stack

- **Frontend:** Next.js (App Router), TypeScript, Tailwind CSS
- **Backend:** Node.js, Express.js, TypeScript (local server or Vercel serverless function)
- **Database:** PostgreSQL (Neon in production) with plain SQL migrations (`database/`)
- **Auth:** bcrypt password hashing, JWT in an HTTP-only cookie
- **AI:** Gemini API (production) or Ollama local REST API (development), embeddings + generation, with keyword-retrieval fallback
- **PDF:** pdfkit, generated on demand

## Getting started

Prerequisites: Node.js 20+ and PostgreSQL 14+ (or a free Neon database).
Ollama is optional for local AI; a Gemini API key works instead.

```bash
cd backend && npm ci && cp .env.example .env   # set DATABASE_URL, JWT_SECRET, FRONTEND_URL
npm run migrate && npm run seed && npm run dev # API on :5000
cd ../frontend && npm ci && npm run dev        # UI on :3000
```

Full setup — database creation, migration order, environment variables, Ollama
models and first-admin creation — is documented step by step in
[docs/DEVELOPMENT.md](docs/DEVELOPMENT.md). Production deploy (Vercel +
Neon, environment variables, migrate/seed commands) is section 82 there.

## Author

Built by [Rithish Krishna A](https://github.com/Rithishkrish25) — Full Stack & AI Engineer.
