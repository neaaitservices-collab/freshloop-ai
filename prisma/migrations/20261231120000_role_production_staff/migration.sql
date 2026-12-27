-- Add production floor role (additive enum value).
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'PRODUCTION_STAFF';