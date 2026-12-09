import { betterAuth } from "better-auth";
import { jwt, organization } from "better-auth/plugins";
import { oauthProvider } from "@better-auth/oauth-provider";
import { D1Dialect } from "kysely-d1";

export interface AuthEnv {
  AUTH_DB: D1Database;
  BETTER_AUTH_SECRET?: string;
  BETTER_AUTH_URL?: string;
}

export const OAUTH_SCOPES = ["openid", "profile", "email", "offline_access", "sales:read", "sales:write", "inventory:read", "inventory:write"] as const;

const ensuredResourceOrigins = new Set<string>();

/**
 * Ensures the MCP endpoint resource identifier (`${origin}/mcp`) is registered in D1's
 * `oauthResource` table so RFC 8707 `resource=` parameters never fail with `invalid_target`
 * on newly provisioned databases.
 */
export async function ensureOAuthResource(
  db: D1Database,
  origin: string,
  scopes: readonly string[],
): Promise<void> {
  const identifier = `${origin}/mcp`;
  if (ensuredResourceOrigins.has(identifier)) {
    return;
  }
  const now = new Date().toISOString();
  await db
    .prepare(
      'INSERT OR IGNORE INTO "oauthResource" ("id", "identifier", "name", "allowedScopes", "disabled", "createdAt", "updatedAt") VALUES (?1, ?2, ?3, ?4, 0, ?5, ?6)',
    )
    .bind(
      `res-${origin.replace(/[^a-z0-9]/gi, "-")}`,
      identifier,
      "Stockroom MCP Server",
      JSON.stringify(scopes),
      now,
      now,
    )
    .run();
  ensuredResourceOrigins.add(identifier);
}

export function createAuth(env: AuthEnv, origin: string) {
  const baseURL = env.BETTER_AUTH_URL || origin;

  return betterAuth({
    database: {
      dialect: new D1Dialect({ database: env.AUTH_DB }),
      type: "sqlite",
    },
    secret:
      env.BETTER_AUTH_SECRET || "dev-only-secret-change-in-production-32c",
    baseURL,
    emailAndPassword: {
      enabled: true,
    },
    plugins: [
      jwt(),
      organization(),
      oauthProvider({
        loginPage: "/sign-in",
        consentPage: "/consent",
        allowDynamicClientRegistration: true,
        allowUnauthenticatedClientRegistration: true,
        enforcePerClientResources: false,
        scopes: [...OAUTH_SCOPES],
      }),
    ],
    databaseHooks: {
      user: {
        create: {
          after: async (user) => {
            const orgId = crypto.randomUUID();
            const memberId = crypto.randomUUID();
            const now = new Date().toISOString();
            const slug = `personal-${user.id.slice(0, 8)}`;

            await env.AUTH_DB.prepare(
              "INSERT INTO organization (id, name, slug, createdAt) VALUES (?1, ?2, ?3, ?4)",
            )
              .bind(orgId, `${user.name}'s Company`, slug, now)
              .run();

            await env.AUTH_DB.prepare(
              "INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES (?1, ?2, ?3, ?4, ?5)",
            )
              .bind(memberId, orgId, user.id, "admin", now)
              .run();
          },
        },
      },
    },
  });
}
