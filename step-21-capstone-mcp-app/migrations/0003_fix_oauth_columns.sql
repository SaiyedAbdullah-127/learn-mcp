DROP TABLE IF EXISTS "jwks";
DROP TABLE IF EXISTS "invitation";
DROP TABLE IF EXISTS "oauthClient";
DROP TABLE IF EXISTS "oauthResource";
DROP TABLE IF EXISTS "oauthClientResource";
DROP TABLE IF EXISTS "oauthRefreshToken";
DROP TABLE IF EXISTS "oauthAccessToken";
DROP TABLE IF EXISTS "oauthConsent";
DROP TABLE IF EXISTS "oauthClientAssertion";

CREATE TABLE IF NOT EXISTS "jwks" ("id" text not null primary key, "publicKey" text not null, "privateKey" text not null, "createdAt" text not null, "expiresAt" text, "alg" text, "crv" text);
CREATE TABLE IF NOT EXISTS "invitation" ("id" text not null primary key, "organizationId" text not null, "email" text not null, "role" text, "status" text not null, "expiresAt" text not null, "createdAt" text not null, "inviterId" text not null);
CREATE TABLE IF NOT EXISTS "oauthClient" ("id" text not null primary key, "clientId" text not null unique, "clientSecret" text, "clientDiscoveryId" text, "disabled" integer, "skipConsent" integer, "enableEndSession" integer, "subjectType" text, "scopes" text, "clientCredentialsScopes" text, "userId" text, "createdAt" text, "updatedAt" text, "name" text, "uri" text, "icon" text, "contacts" text, "tos" text, "policy" text, "softwareId" text, "softwareVersion" text, "softwareStatement" text, "redirectUris" text not null, "postLogoutRedirectUris" text, "backchannelLogoutUri" text, "backchannelLogoutSessionRequired" integer, "tokenEndpointAuthMethod" text, "applicationType" text, "jwks" text, "jwksUri" text, "grantTypes" text, "responseTypes" text, "requirePKCE" integer, "dpopBoundAccessTokens" integer, "referenceId" text, "metadata" text);
CREATE TABLE IF NOT EXISTS "oauthResource" ("id" text not null primary key, "identifier" text not null unique, "name" text not null, "accessTokenTtl" integer, "refreshTokenTtl" integer, "signingAlgorithm" text, "signingKeyId" text, "allowedScopes" text, "customClaims" text, "dpopBoundAccessTokensRequired" integer, "disabled" integer, "createdAt" text, "updatedAt" text, "policyVersion" integer, "metadata" text);
CREATE TABLE IF NOT EXISTS "oauthClientResource" ("id" text not null primary key, "clientId" text not null, "resourceId" text not null, "metadata" text, "createdAt" text);
CREATE TABLE IF NOT EXISTS "oauthRefreshToken" ("id" text not null primary key, "token" text not null unique, "clientId" text not null, "sessionId" text, "userId" text not null, "referenceId" text, "authorizationCodeId" text, "resources" text, "requestedUserInfoClaims" text, "expiresAt" text, "createdAt" text, "revoked" text, "rotatedAt" text, "rotationReplayResponse" text, "rotationReplayExpiresAt" text, "authTime" text, "confirmation" text, "scopes" text not null);
CREATE TABLE IF NOT EXISTS "oauthAccessToken" ("id" text not null primary key, "token" text unique, "clientId" text not null, "sessionId" text, "userId" text, "referenceId" text, "authorizationCodeId" text, "resources" text, "requestedUserInfoClaims" text, "refreshId" text, "expiresAt" text, "createdAt" text, "revoked" text, "confirmation" text, "scopes" text not null);
CREATE TABLE IF NOT EXISTS "oauthConsent" ("id" text not null primary key, "clientId" text not null, "userId" text, "referenceId" text, "resources" text, "requestedUserInfoClaims" text, "scopes" text not null, "createdAt" text, "updatedAt" text);
CREATE TABLE IF NOT EXISTS "oauthClientAssertion" ("id" text not null primary key, "expiresAt" text not null);
