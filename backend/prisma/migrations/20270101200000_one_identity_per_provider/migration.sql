-- One external identity per provider and account, also when two requests link at the same moment.
-- Additive: no data is changed or removed.
CREATE UNIQUE INDEX "user_identities_userId_provider_key" ON "user_identities"("userId", "provider");
