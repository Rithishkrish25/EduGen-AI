# EduGen AI

Smart learning for students, smarter teaching for educators.

EduGen AI is a full-stack educational platform that generates academic content —
notes, question banks, quizzes and question papers — grounded in the actual
syllabus materials uploaded by staff.

**Live demo:** https://edu-gen-ai-cyan.vercel.app

> Note: AI features run on a locally hosted Ollama instance, so generation may
> not be available in the public demo. The interface and workflows are fully
> explorable.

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
- **Backend:** Node.js, Express.js, TypeScript
- **Database:** PostgreSQL with plain SQL migrations (`database/`)
- **Auth:** bcrypt password hashing, JWT in an HTTP-only cookie
- **AI:** Ollama local REST API (embeddings + generation)
- **PDF:** pdfkit, generated on demand

## Getting started

Prerequisites: Node.js 20+, PostgreSQL 14+, and [Ollama](https://ollama.com)
running locally.

Full setup — database creation, migration order, environment variables, Ollama
models and first-admin creation — is documented step by step in
[docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

## Author

Built by [Rithish Krishna A](https://github.com/Rithishkrish25) — Full Stack & AI Engineer.
