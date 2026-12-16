import { timingSafeEqual } from "node:crypto";
import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { nextCookies } from "better-auth/next-js";
import { bearer, deviceAuthorization, username } from "better-auth/plugins";
import type { GoogleProfile } from "better-auth/social-providers";
import { db } from "~/server/clients/db";
import { env } from "~/env";
import { encryptSecret, isEncrypted } from "~/server/clients/crypto";
import {
  USERNAME_MIN_LENGTH,
  USERNAME_MAX_LENGTH,
  isValidUsernameChars,
} from "~/lib/username";
import { getRedis, isRedisConfigured } from "./clients/redis";
import { mcpOAuthAfterHook, mcpOAuthBeforeHook } from "./mcp/oauth-hooks";
import { mcpOAuthPlugin } from "./mcp/oauth-plugin";
import {
  decideAccountLink,
  decideSignIn,
  decideSignUp,
  domainsLabel,
  gateMessage,
  googleEmailVerified,
  isDomainLockActive,
  isPasswordAuthPath,
  isSignInGateActive,
  parseCsvList,
  sessionHookResult,
  type EmailGate,
  type GateCode,
  type GateMessageLabels,
} from "./auth-gate";
import { z } from "zod";

const rateLimitValueSchema = z.object({
  count: z.coerce.number(),
  lastRequest: z.coerce.number(),
});

const redisRateLimitStorage = isRedisConfigured()
  ? {
      customStorage: {
        get: async (key: string) => {
          // Fail open on any Redis/parse failure - a rate-limit store outage
          // must not 500 every auth endpoint.
          try {
            const redis = getRedis();
            const value = redis ? await redis.get(key) : null;
            const parsedValue = value
              ? rateLimitValueSchema.parse(JSON.parse(value))
              : null;
            return {
              key,
              count: parsedValue?.count ?? 0,
              lastRequest: parsedValue?.lastRequest ?? 0,
            };
          } catch (error) {
            console.error("rate-limit storage get failed:", error);
            return undefined;
          }
        },
        set: async (
          key: string,
          value: { count: number; lastRequest: number },
        ) => {
          try {
            const redis = getRedis();
            if (!redis) return;
            // TTL must outlive the longest configured window (900s for
            // /request-password-reset) or counts reset mid-window.
            await redis.set(key, JSON.stringify(value), "EX", 900);
          } catch (error) {
            console.error("rate-limit storage set failed:", error);
          }
        },
      },
    }
  : {};

// Who may CREATE an account. Registration is OPEN to everyone unless
// SIGNUP_RESTRICTED="true". When restricted, allowed if ANY of these match:
//   - email on a domain listed in ALLOWED_EMAIL_DOMAINS - applies to BOTH
//     password and Google sign-up.
//   - email on the explicit ALLOWED_EMAILS list ("anyone I tell you").
//   - a valid SIGNUP_INVITE_CODE (password form only, via the x-invite-code
//     header) - lets anyone with the code in regardless of email.
// Enforced in the user.create.before hook so Google sign-up can't slip past the
// email gate (OAuth carries no invite-code header).
// No domain is hardcoded here: the allow-list comes entirely from env vars.
//
// Who may SIGN IN (override 7, docs/competitor-radar.md WP5): when
// ALLOWED_EMAIL_DOMAINS is set, every session creation (password, username,
// Google, Vercel) requires an allowed domain or an ALLOWED_EMAILS address -
// the session.create.before hook. Stricter, opt-in controls:
//   - AUTH_DOMAIN_LOCK="true" (needs ALLOWED_EMAIL_DOMAINS): no password
//     sign-up, unverified users can't sign in, no SSO linking onto unverified
//     password accounts, and Google's `hd` claim decides emailVerified.
//   - AUTH_SSO_ONLY="true": password sign-in and sign-up are off (ignored
//     unless an SSO provider is configured, so nobody is locked out).
// With all of these unset, behaviour is exactly as before.
// The decisions themselves are pure functions in auth-gate.ts.
const signupRestricted = env.SIGNUP_RESTRICTED === "true";

const BASE_ALLOWED_DOMAINS: string[] = [];

const gate: EmailGate = {
  domains: Array.from(
    new Set([
      ...BASE_ALLOWED_DOMAINS,
      ...parseCsvList(env.ALLOWED_EMAIL_DOMAINS),
    ]),
  ),
  emails: parseCsvList(env.ALLOWED_EMAILS),
};

const googleEnabled = !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
const vercelEnabled = !!(
  env.SSO_VERCEL_CLIENT_ID && env.SSO_VERCEL_CLIENT_SECRET
);
const ssoProviderNames = [
  ...(googleEnabled ? ["Google"] : []),
  ...(vercelEnabled ? ["Vercel"] : []),
];

const gateActive = isSignInGateActive(gate);
const lock = isDomainLockActive({ flag: env.AUTH_DOMAIN_LOCK, gate });
const ssoOnly = env.AUTH_SSO_ONLY === "true" && ssoProviderNames.length > 0;

if (env.AUTH_DOMAIN_LOCK === "true" && !lock) {
  console.warn(
    "[auth] AUTH_DOMAIN_LOCK=true is ignored: ALLOWED_EMAIL_DOMAINS is empty.",
  );
}
if (env.AUTH_SSO_ONLY === "true" && !ssoOnly) {
  console.warn(
    "[auth] AUTH_SSO_ONLY=true is ignored: no SSO provider (Google or Vercel) is configured.",
  );
}

// Exported so the login page can show the real gate (configured domains,
// invited addresses, invite-code availability) instead of a hardcoded guess.
export function signupRestrictionMessage(): string {
  const ways: string[] = [];
  if (gate.domains.length) {
    ways.push(`an email on ${gate.domains.map((d) => `@${d}`).join(", ")}`);
  }
  if (gate.emails.length) ways.push("a specifically-invited address");
  if (env.SIGNUP_INVITE_CODE) ways.push("a valid invite code");
  if (!ways.length) return "Sign-up is currently closed on this instance.";
  return `Sign-up is restricted - requires ${ways.join(", or ")}.`;
}

function gateLabels(): GateMessageLabels {
  return {
    domainsLabel: domainsLabel(gate),
    restrictionMessage: signupRestrictionMessage(),
    ssoLabel: ssoProviderNames.join(" or ") || undefined,
  };
}

// What the login page renders: which buttons exist and whether the password
// forms are shown.
export function loginGateConfig(): {
  googleEnabled: boolean;
  vercelEnabled: boolean;
  ssoOnly: boolean;
  passwordSignUpDisabled: boolean;
  allowedDomainsLabel: string;
} {
  return {
    googleEnabled,
    vercelEnabled,
    ssoOnly,
    passwordSignUpDisabled: ssoOnly || lock,
    allowedDomainsLabel: domainsLabel(gate),
  };
}

// A denial on the OAuth callback becomes /login?error=<message with spaces
// replaced by "_">, so those messages are short codes the login page maps.
function oauthErrorCode(code: GateCode): string {
  return code === "signup_restricted" ? "signup restricted" : code.replace(/_/g, " ");
}

// Constant-time check of the shared signup code (x-invite-code header). When a
// code is configured and matches, anyone may sign up regardless of email.
function inviteCodeValid(supplied: string): boolean {
  const expected = env.SIGNUP_INVITE_CODE;
  if (!expected || !supplied) return false;
  const a = Buffer.from(supplied);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

// The one client allowed to start the device flow: the Claw app.
export const MOBILE_CLIENT_ID = "trustclaw-mobile";

// The sign-in gate for paths that hold a user but create no session: the MCP
// connector's consent screen and every request its tokens make. A user who
// could no longer sign in can no longer use a token either.
export function userPassesSignInGate(user: {
  email: string | null;
  emailVerified: boolean;
}): boolean {
  return decideSignIn({
    email: user.email,
    emailVerified: user.emailVerified,
    path: null,
    ssoOnly,
    gateActive,
    lock,
    gate,
  }).allowed;
}

// OAuth provider tokens (Google access/refresh/id) are secrets - encrypt them
// at rest with the same AES-256-GCM envelope as the API keys. The app never
// reads them back (Google tools go through Composio), so encrypt-on-write is
// sufficient; nothing needs to decrypt them.
const ACCOUNT_TOKEN_FIELDS = [
  "accessToken",
  "refreshToken",
  "idToken",
] as const;

function encryptAccountTokens<T extends Record<string, unknown>>(account: T): T {
  const next: Record<string, unknown> = { ...account };
  for (const field of ACCOUNT_TOKEN_FIELDS) {
    const value = next[field];
    if (typeof value === "string" && value.length > 0 && !isEncrypted(value)) {
      next[field] = encryptSecret(value);
    }
  }
  return next as T;
}

export const auth = betterAuth({
  secret: env.BETTER_AUTH_SECRET,
  baseURL: env.NEXT_PUBLIC_APP_URL,
  ...(googleEnabled || vercelEnabled
    ? {
        socialProviders: {
          ...(googleEnabled
            ? {
                google: {
                  clientId: env.GOOGLE_CLIENT_ID!,
                  clientSecret: env.GOOGLE_CLIENT_SECRET!,
                  // Account-chooser hint only; the lock's real check is
                  // mapProfileToUser below.
                  ...(env.GOOGLE_HOSTED_DOMAIN
                    ? { hd: env.GOOGLE_HOSTED_DOMAIN }
                    : {}),
                  // Under the lock, a Google account is verified only with a
                  // Workspace `hd` in the allowed domains (or an ALLOWED_EMAILS
                  // address). Spread after the claim in Better Auth's Google
                  // provider, so this overrides email_verified.
                  ...(lock
                    ? {
                        mapProfileToUser: (p: GoogleProfile) => ({
                          emailVerified: googleEmailVerified({
                            emailVerifiedClaim: p.email_verified,
                            hd: p.hd,
                            email: p.email,
                            lock,
                            gate,
                          }),
                        }),
                      }
                    : {}),
                },
              }
            : {}),
          ...(vercelEnabled
            ? {
                // "Sign in with Vercel"; callback /api/auth/callback/vercel.
                vercel: {
                  clientId: env.SSO_VERCEL_CLIENT_ID!,
                  clientSecret: env.SSO_VERCEL_CLIENT_SECRET!,
                  scope: ["openid", "email", "profile"],
                },
              }
            : {}),
        },
      }
    : {}),
  databaseHooks: {
    user: {
      create: {
        before: async (user, ctx) => {
          // Open registration by default. SIGNUP_RESTRICTED keeps the legacy
          // gate (a valid invite code on the password form, OR an allowed
          // email - OAuth carries no code header so it relies on the email
          // gate). The sign-in gate, the lock and SSO-only are layered on top
          // (auth-gate.ts decideSignUp).
          const path = ctx?.path ?? null;
          const code = ctx?.headers?.get("x-invite-code")?.trim() ?? "";
          const decision = decideSignUp({
            email: user.email,
            emailVerified: user.emailVerified === true,
            path,
            inviteCodeValid: inviteCodeValid(code),
            signupRestricted,
            ssoOnly,
            lock,
            gate,
          });
          if (decision.allowed) return { data: user };
          throw new APIError("FORBIDDEN", {
            message: isPasswordAuthPath(path)
              ? gateMessage(decision.code, gateLabels())
              : oauthErrorCode(decision.code),
          });
        },
      },
    },
    account: {
      create: {
        before: async (account, ctx) => {
          // Never link an SSO account onto a user whose password account has
          // an unverified email: whoever registered it may not own the address
          // (decideAccountLink). Lookups go through Better Auth's adapter so
          // they see rows from its open transaction.
          if (account.providerId !== "credential") {
            const adapter = ctx?.context.internalAdapter;
            const accounts = adapter
              ? await adapter.findAccounts(account.userId)
              : await db.account.findMany({
                  where: { userId: account.userId },
                  select: { providerId: true },
                });
            const hasCredential = accounts.some(
              (a) => a.providerId === "credential",
            );
            let userEmailVerified = false;
            if (hasCredential) {
              const owner = adapter
                ? await adapter.findUserById(account.userId)
                : await db.user.findUnique({
                    where: { id: account.userId },
                    select: { emailVerified: true },
                  });
              userEmailVerified = owner?.emailVerified === true;
            }
            const decision = decideAccountLink({
              providerId: account.providerId,
              userHasCredentialAccount: hasCredential,
              userEmailVerified,
            });
            if (!decision.allowed) {
              throw new APIError("FORBIDDEN", {
                message: gateMessage(decision.code, gateLabels()),
              });
            }
          }
          return { data: encryptAccountTokens(account) };
        },
      },
      update: {
        before: async (account) => ({ data: encryptAccountTokens(account) }),
      },
    },
    session: {
      create: {
        before: async (session, ctx) => {
          // Override 7: the sign-in gate runs on every session creation.
          // Nothing to check when no gate, lock or SSO-only is configured.
          if (!gateActive && !lock && !ssoOnly) return;
          const path = ctx?.path ?? null;
          const adapter = ctx?.context.internalAdapter;
          const user = adapter
            ? await adapter.findUserById(session.userId)
            : await db.user.findUnique({
                where: { id: session.userId },
                select: { email: true, emailVerified: true },
              });
          const decision = decideSignIn({
            email: user?.email ?? null,
            emailVerified: user?.emailVerified === true,
            path,
            ssoOnly,
            gateActive,
            lock,
            gate,
          });
          const result = sessionHookResult(decision, path, gateLabels());
          if (result.kind === "throw") {
            throw new APIError("FORBIDDEN", { message: result.message });
          }
          // false -> Better Auth's OAuth callback redirects to
          // /login?error=unable_to_create_session.
          if (result.kind === "deny_silently") return false;
        },
      },
    },
  },
  trustedOrigins: [
    env.NEXT_PUBLIC_APP_URL,
    ...(process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? [`https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`]
      : []),
    ...(process.env.VERCEL_URL ? [`https://${process.env.VERCEL_URL}`] : []),
    // A preview is usually opened on its branch URL, not the per-deployment
    // one above - without this, sign-in on a PR preview fails "Invalid origin".
    ...(process.env.VERCEL_BRANCH_URL
      ? [`https://${process.env.VERCEL_BRANCH_URL}`]
      : []),
  ],
  database: prismaAdapter(db, { provider: "postgresql" }),
  emailAndPassword: {
    enabled: true,
    requireEmailVerification: false,
    sendResetPassword: async ({ user, url }) => {
      // No email provider is wired in, so the reset link is surfaced in the
      // server logs for this self-hosted instance. To enable real email
      // delivery, replace this body with your provider (Resend / SMTP /
      // Composio Gmail) - it's the only line that needs to change.
      console.warn(
        `\n========== PASSWORD RESET REQUEST ==========\n` +
          `account: ${user.email}\n` +
          `reset link: ${url}\n` +
          `(open this link to set a new password)\n` +
          `============================================\n`,
      );
    },
  },
  emailVerification: {
    sendOnSignUp: false,
  },
  plugins: [
    username({
      minUsernameLength: USERNAME_MIN_LENGTH,
      maxUsernameLength: USERNAME_MAX_LENGTH,
      // Override BOTH validators: the plugin's default (/^[a-zA-Z0-9_.]+$/)
      // rejects hyphens, and it validates the normalized username AND the
      // display username separately - so without both, a handle like
      // "casey-5672" fails on the display-name check even if the first passes.
      usernameValidator: isValidUsernameChars,
      displayUsernameValidator: isValidUsernameChars,
      // Names are stored in small letters, so look them up that way too:
      // otherwise "Sam" reads as free while "sam" is taken, and the sign-up
      // fails in the database with no hint about why.
      validationOrder: { username: "post-normalization" },
    }),
    // The native app signs in with the device flow (RFC 8628): it shows a
    // code, the user approves it at /device on the web, and the app polls for
    // a session token. Every session still passes the sign-in gate above.
    deviceAuthorization({
      expiresIn: "10m",
      interval: "5s",
      verificationUri: "/device",
      validateClient: (clientId) => clientId === MOBILE_CLIENT_ID,
    }),
    // ...and sends that token as `Authorization: Bearer`, which this turns
    // into the session cookie for getSession (tRPC, /api/chat).
    bearer(),
    // The MCP connector's OAuth server (claude.ai custom connectors): client
    // registration and tokens for /api/mcp. Codes come only from the consent
    // screen at /oauth/authorize; see src/server/mcp/.
    mcpOAuthPlugin(),
    nextCookies(),
  ],
  hooks: {
    before: mcpOAuthBeforeHook,
    after: mcpOAuthAfterHook,
  },
  session: {
    expiresIn: 30 * 24 * 60 * 60,
    updateAge: 24 * 60 * 60,
  },
  rateLimit: {
    enabled: true,
    window: 60,
    max: 100,
    customRules: {
      "/sign-in/username": {
        window: 10,
        max: 5,
      },
      "/sign-up/email": {
        window: 60,
        max: 5,
      },
      // Each request generates a token and prints a reset link to the server
      // log - keep it tight to prevent token churn / log flooding.
      "/request-password-reset": {
        window: 900,
        max: 3,
      },
      // Open to anyone on the internet (RFC 7591 registration, token calls).
      "/mcp/register": {
        window: 60,
        max: 10,
      },
      "/mcp/token": {
        window: 60,
        max: 30,
      },
    },
    ...redisRateLimitStorage,
  },
  advanced: {
    ipAddress: {
      ipAddressHeaders: ["x-forwarded-for", "x-real-ip"],
    },
  },
});

export type Session = typeof auth.$Infer.Session;
