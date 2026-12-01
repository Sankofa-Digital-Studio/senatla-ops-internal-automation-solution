-- Roles for the synthetic fixture, provisioned before loading migrations or a dump.
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
