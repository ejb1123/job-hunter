-- Work eligibility on the profile. Application forms ask these as knockout
-- questions; the ATS knockout prep reads them instead of guessing. Set them
-- under Settings, Profile.

ALTER TABLE profile
  ADD COLUMN work_authorization text
    CHECK (work_authorization IN ('us_citizen', 'permanent_resident', 'needs_sponsorship')),
  ADD COLUMN clearance text
    CHECK (clearance IN ('none', 'willing', 'secret', 'top_secret', 'ts_sci')),
  ADD COLUMN clearance_note text;
