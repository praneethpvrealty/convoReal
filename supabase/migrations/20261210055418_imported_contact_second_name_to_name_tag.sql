UPDATE public.contacts
SET
  name_tag = NULLIF(
    concat_ws(' ', NULLIF(trim(second_name), ''), NULLIF(trim(name_tag), '')),
    ''
  ),
  second_name = NULL
WHERE source IN ('Phonebook', 'phone_import')
  AND NULLIF(trim(second_name), '') IS NOT NULL;
