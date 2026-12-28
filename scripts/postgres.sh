#!/bin/sh
set -eu
psql -v ON_ERROR_STOP=1 -h postgres -U postgres -d postgres <<'SQL'
\getenv studio_pass STUDIO_PASSWORD
\getenv n8n_pass N8N_PASSWORD
SELECT format('CREATE ROLE content_studio LOGIN PASSWORD %L', :'studio_pass')
 WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname='content_studio') \gexec
SELECT format('CREATE ROLE n8n LOGIN PASSWORD %L', :'n8n_pass')
 WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname='n8n') \gexec
SELECT 'CREATE DATABASE content_studio OWNER content_studio'
 WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname='content_studio') \gexec
SELECT 'CREATE DATABASE n8n OWNER n8n'
 WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname='n8n') \gexec
REVOKE CONNECT ON DATABASE content_studio, n8n FROM PUBLIC;
GRANT CONNECT ON DATABASE content_studio TO content_studio;
GRANT CONNECT ON DATABASE n8n TO n8n;
SQL
