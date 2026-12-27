-- Open sign-up: anyone can create a brokerage account without a beta
-- invitation. This is the kill switch migration 189 documents;
-- handle_new_user() and bootstrap_staff_account() both skip the invite
-- check while it is off, and /signup stops showing the invite-only
-- wall. Beta and team invitation links keep working.
--
-- Not additive: it changes behaviour in production the moment it runs.
-- Apply after the PR is merged into main.
--
-- To close sign-up again: UPDATE beta_program SET gate_enabled = TRUE;

UPDATE beta_program
SET gate_enabled = FALSE
WHERE gate_enabled;
