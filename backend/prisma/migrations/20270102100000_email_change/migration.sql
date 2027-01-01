-- Confirmation links for a changed e-mail address. Additive: existing rows are unchanged.
ALTER TYPE "AuthTokenPurpose" ADD VALUE 'EMAIL_CHANGE';
