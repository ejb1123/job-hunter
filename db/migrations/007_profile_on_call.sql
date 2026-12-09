-- On-call / shift availability on the profile, next to work authorization and
-- clearance (migration 006): a form-question answer, not a resume claim.

ALTER TABLE profile
  ADD COLUMN accepts_on_call boolean,
  ADD COLUMN on_call_note text;
