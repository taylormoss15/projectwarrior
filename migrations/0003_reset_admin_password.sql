-- One-time admin password reset (2026-12-21), requested by the owner.
-- Replaces the admin password with a temporary one given to the owner directly,
-- signs out existing admin sessions, and clears sign-in lockouts.
-- Family data, results and paired boards are untouched.
-- Change the temporary password in Admin -> Apps and board -> Admin password.
-- Only replaces an existing password: a brand-new install still goes through first-time setup.
UPDATE meta SET value = 'pbkdf2$100000$8d771cf8e8ff5cb001d83648cc5a60aa$6d58ac6d203baac9e0dd6768e317c661820f9f5bff7fc98705bb0a0e26822ae1' WHERE key = 'admin_hash';
DELETE FROM auth_sessions WHERE kind = 'admin';
DELETE FROM auth_attempts;
