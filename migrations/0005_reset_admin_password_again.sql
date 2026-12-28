-- One-time admin password reset (2026-12-28), requested by the owner.
-- Replaces an existing admin password with a temporary one given to the owner directly,
-- signs out admin sessions and clears all sign-in lockouts. A brand-new install still
-- goes through first-time setup (UPDATE only). Family data and paired boards are untouched.
UPDATE meta SET value = 'pbkdf2$100000$6a280bdcd0fca1b11b4ed6273bfa4562$7dc1c44e87e4a139e04c0688b037057011ac8483e6e91f0d47ff4fa0c0893439' WHERE key = 'admin_hash';
DELETE FROM auth_sessions WHERE kind = 'admin';
DELETE FROM auth_attempts;
