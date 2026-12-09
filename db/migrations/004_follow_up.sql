-- A dated follow-up reminder on an application: "chase the
-- recruiter on the 14th". One per application; clearing it sets both back to
-- NULL. Due and overdue reminders show on Today and feed the briefing.
ALTER TABLE applications
  ADD COLUMN follow_up_at   date,
  ADD COLUMN follow_up_note text CHECK (follow_up_note IS NULL OR length(follow_up_note) <= 2000);
