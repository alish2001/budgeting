-- The keys our own Better Auth signs its tokens with (its `jwt` plugin). The private
-- half is stored encrypted. Unused when someone else runs login.
create table auth_keys (
  id uuid primary key default gen_random_uuid(),
  "publicKey" text not null,
  "privateKey" text not null,
  "createdAt" timestamptz not null,
  "expiresAt" timestamptz,
  alg text,
  crv text
);
