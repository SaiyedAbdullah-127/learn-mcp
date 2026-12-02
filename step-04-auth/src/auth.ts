import { betterAuth } from "better-auth";
import { jwt, organization } from "better-auth/plugins";
import { oauthProvider } from "@better-auth/oauth-provider";
import { D1Dialect } from "kysely-d1";

export interface AuthEnv {
  AUTH_DB: D1Database;
  BETTER_AUTH_SECRET?: string;
  BETTER_AUTH_URL?: string;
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
        scopes: [
          "openid",
          "profile",
          "email",
          "offline_access",
          "notes:read",
          "notes:write",
        ],
      }),
    ],
    databaseHooks: {
      user: {
        create: {
          after: async (user) => {
            // Create a personal company on a user's first sign-in so every user
            // always belongs to an organization (tenant).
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
