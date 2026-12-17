-- 021_notifications.sql
-- In-app notifications: one row per recipient user.
-- Created by backend/src/services/notifications.service.ts
-- (notifyUser / notifyUsers / notifyRole / notifyStudentsForSubject).
--
-- Do not run automatically. Apply manually via psql, as with every other
-- migration in this project:
--   psql -h <host> -U <user> -d <db> -f 021_notifications.sql
--
-- Idempotent: CREATE TABLE / INDEX IF NOT EXISTS — safe to re-run.

CREATE TABLE IF NOT EXISTS notifications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    type VARCHAR(40) NOT NULL CHECK (type IN (
        'quiz_assigned',
        'online_class_scheduled',
        'question_paper_approved',
        'account_approved',
        'general'
    )),
    title VARCHAR(255) NOT NULL,
    body TEXT,
    -- Internal app path only (e.g. /student/quizzes/<id>); enforced in the
    -- service layer so a notification can never become an open redirect.
    link TEXT,
    is_read BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Main list query: own notifications, newest first.
CREATE INDEX IF NOT EXISTS notifications_user_created_idx
    ON notifications (user_id, created_at DESC);

-- Unread badge count + unread-only filter (partial: stays small).
CREATE INDEX IF NOT EXISTS notifications_user_unread_idx
    ON notifications (user_id)
    WHERE is_read = FALSE;
