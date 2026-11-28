select tests.ok((select count(*) from public.permissions) > 30, 'catalogue de permissions chargé');
