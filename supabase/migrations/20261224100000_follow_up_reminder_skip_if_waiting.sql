-- The stock Follow-up Reminder is described as nudging a contact who has
-- not replied, but it was sent to contacts whose own message was still
-- unanswered. Automations created from it get the switch the template now
-- carries.
UPDATE public.automation_steps
SET step_config = step_config || '{"skip_if_waiting": true}'::jsonb
WHERE step_type = 'send_message'
  AND step_config->>'text' = 'Just circling back — did you have any other questions for us? Happy to help!'
  AND NOT (step_config ? 'skip_if_waiting');
