UPDATE public.contacts
SET
  name_tag = NULLIF(
    concat_ws(' ', NULLIF(trim(second_name), ''), NULLIF(trim(name_tag), '')),
    ''
  ),
  second_name = NULL
WHERE source IN ('Phonebook', 'phone_import')
  AND created_at < '2026-12-09 12:04:37+00'
  AND array_length(regexp_split_to_array(trim(second_name), '\s+'), 1) >= 3;
