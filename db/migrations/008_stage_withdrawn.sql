-- A closed stage for applications the user closes themselves: the posting
-- went stale or they decided not to
-- pursue it. "rejected" and "ghosted" both claim something the employer did;
-- using either for "I closed it" would falsify the pipeline record.

ALTER TABLE applications DROP CONSTRAINT applications_status_check;
ALTER TABLE applications ADD CONSTRAINT applications_status_check
  CHECK (status IN ('discovered', 'applied', 'screen', 'interview', 'offer', 'rejected', 'ghosted', 'withdrawn'));

ALTER TABLE application_events DROP CONSTRAINT application_events_type_check;
ALTER TABLE application_events ADD CONSTRAINT application_events_type_check
  CHECK (type IN ('discovered', 'applied', 'screen', 'interview', 'offer', 'rejected', 'ghosted', 'withdrawn', 'note'));
