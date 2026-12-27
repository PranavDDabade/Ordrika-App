-- Ensure the isolated E2E test database exists alongside the development database.
SELECT 'CREATE DATABASE cafeflow_e2e_test'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'cafeflow_e2e_test')\gexec
