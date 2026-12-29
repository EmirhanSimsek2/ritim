-- Clock time of a suggested exam/deadline, and a hash of the message text so a correction sent under the same
-- subject is no longer dropped as a copy (NULL = older row, keeps the subject-only rule).
-- Apply to remote D1 BEFORE deploying the Worker that reads these columns.

ALTER TABLE mail_suggestions ADD COLUMN start_time TEXT;
ALTER TABLE mail_suggestions ADD COLUMN content_hash TEXT;

-- job_status 'mail' = last ingest with a real mail (the Apps Script heartbeat does not count). Start from the last
-- known one, so a forward that is already broken shows up too.
INSERT OR IGNORE INTO job_status(name,last_ok_at)
SELECT 'mail', latest FROM (SELECT MAX(created_at) AS latest FROM mail_suggestions WHERE source='mail')
WHERE latest IS NOT NULL;
