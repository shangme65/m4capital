import "server-only";
import { AuthOptions } from "next-auth";
import { JWT } from "next-auth/jwt";
import CredentialsProvider from "next-auth/providers/credentials";
import FacebookProvider from "next-auth/providers/facebook";
import GoogleProvider from "next-auth/providers/google";
import { prisma } from "./prisma";
import bcrypt from "bcryptjs";
import { User } from "@prisma/client";
import { generateId } from "./generate-id";
import { sendPushNotification } from "./push-notifications";
import {
  allowTwoFactorAttempt,
  clearTwoFactorAttempts,
} from "./two-factor-attempts";

// Temporary store for user-agent strings captured in authorize() and read in events.signIn()
const pendingLoginAgents = new Map<string, string>();

/** Parse a raw User-Agent string into a human-readable device summary */
function parseUserAgent(ua: string): string {
  if (!ua) return "🖥️ Unknown Device";

  // Device type
  let deviceType = "🖥️ Desktop";
  if (/Mobile/i.test(ua) && !/iPad/i.test(ua)) deviceType = "📱 Mobile";
  else if (/Tablet|iPad/i.test(ua)) deviceType = "📟 Tablet";

  // Operating system
  let os = "Unknown OS";
  if (/Windows NT 10|Windows NT 11/i.test(ua)) os = "Windows 10/11";
  else if (/Windows NT 6\.3/i.test(ua)) os = "Windows 8.1";
  else if (/Windows NT 6\.1/i.test(ua)) os = "Windows 7";
  else if (/Windows/i.test(ua)) os = "Windows";
  else if (/Mac OS X/i.test(ua)) {
    const m = ua.match(/Mac OS X ([\_\d]+)/);
    os = m ? `macOS ${m[1].replace(/_/g, ".")}` : "macOS";
  } else if (/Android/i.test(ua)) {
    const m = ua.match(/Android ([\d.]+)/);
    os = m ? `Android ${m[1]}` : "Android";
  } else if (/iPhone OS/i.test(ua)) {
    const m = ua.match(/iPhone OS ([\d_]+)/);
    os = m ? `iOS ${m[1].replace(/_/g, ".")}` : "iOS";
  } else if (/iPad/i.test(ua)) {
    os = "iPadOS";
  } else if (/Linux/i.test(ua)) {
    os = "Linux";
  }

  // Browser
  let browser = "Unknown Browser";
  if (/Edg\//i.test(ua)) browser = "Edge";
  else if (/OPR\/|Opera/i.test(ua)) browser = "Opera";
  else if (/Chrome\/\d/i.test(ua) && !/Chromium/i.test(ua)) browser = "Chrome";
  else if (/Firefox/i.test(ua)) browser = "Firefox";
  else if (/Safari/i.test(ua) && !/Chrome/i.test(ua)) browser = "Safari";
  else if (/Chromium/i.test(ua)) browser = "Chromium";

  return `${deviceType} • ${os} • ${browser}`;
}

export const authOptions: AuthOptions = {
  // Remove adapter when using JWT strategy
  // adapter: PrismaAdapter(prisma),
  providers: [
    GoogleProvider({
      clientId: process.env.GOOGLE_CLIENT_ID!,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
    }),
    FacebookProvider({
      clientId: process.env.FACEBOOK_CLIENT_ID!,
      clientSecret: process.env.FACEBOOK_CLIENT_SECRET!,
    }),
    CredentialsProvider({
      name: "credentials",
      credentials: {
        email: { label: "Email", type: "text" },
        password: { label: "Password", type: "password" },
        twoFactorCode: { label: "2FA Code", type: "text" },
      },
      async authorize(credentials, req) {
        if (!credentials?.email || !credentials?.password) {
          return null;
        }

        // Normalize email to avoid case/whitespace mismatches
        const normalizedEmail = credentials.email.toLowerCase().trim();

        const user = await prisma.user.findUnique({
          where: { email: normalizedEmail },
          select: {
            id: true,
            email: true,
            name: true,
            password: true,
            role: true,
            accountType: true,
            isEmailVerified: true,
            createdAt: true,
            twoFactorEnabled: true,
            twoFactorMethod: true,
            twoFactorSecret: true,
            twoFactorLoginCode: true,
            image: true,
            preferredCurrency: true,
            country: true,
          },
        });

        if (!user || !user.password) {
          return null;
        }

        const isPasswordValid = await bcrypt.compare(
          credentials.password,
          user.password,
        );

        if (!isPasswordValid) {
          return null;
        }

        // Check if email is verified (skip for admin users and users created before verification was implemented)
        // Only enforce for users created after email verification feature was added
        const userCreatedAt = user.createdAt;
        const emailVerificationStartDate = new Date("2025-11-01"); // Adjust this date as needed

        if (
          user.role !== "ADMIN" &&
          !user.isEmailVerified &&
          userCreatedAt >= emailVerificationStartDate
        ) {
          throw new Error("EMAIL_NOT_VERIFIED");
        }

        // Check if user has 2FA enabled
        if (user.twoFactorEnabled) {
          const twoFactorCode = credentials.twoFactorCode;
          const twoFactorMethod = user.twoFactorMethod;

          // If no 2FA code provided, signal that 2FA is required
          if (!twoFactorCode) {
            throw new Error(`2FA_REQUIRED:${twoFactorMethod}`);
          }

          if (!(await allowTwoFactorAttempt(user.id))) {
            throw new Error("2FA_TOO_MANY_ATTEMPTS");
          }

          // Always verified here: nothing the client sends can vouch for it
          if (twoFactorMethod === "APP" && user.twoFactorSecret) {
            // Verify TOTP code from authenticator app
            const speakeasy = require("speakeasy");
            const isValid = speakeasy.totp.verify({
              secret: user.twoFactorSecret,
              encoding: "base32",
              token: twoFactorCode,
              window: 2,
            });

            if (!isValid) {
              throw new Error("INVALID_2FA_CODE");
            }
          } else if (twoFactorMethod === "EMAIL") {
            // Stored by /api/auth/2fa-login in format "CODE:TIMESTAMP"
            const storedData = user.twoFactorLoginCode;
            if (!storedData) {
              throw new Error("2FA_CODE_EXPIRED");
            }

            const [storedCode, timestamp] = storedData.split(":");
            const codeAge = Date.now() - parseInt(timestamp);
            const maxAge = 10 * 60 * 1000; // 10 minutes

            if (!(codeAge <= maxAge)) {
              throw new Error("2FA_CODE_EXPIRED");
            }

            if (storedCode !== twoFactorCode) {
              throw new Error("INVALID_2FA_CODE");
            }

            // Use up the code; if another login got there first, refuse
            const used = await prisma.user.updateMany({
              where: { id: user.id, twoFactorLoginCode: storedData },
              data: { twoFactorLoginCode: null },
            });
            if (used.count !== 1) {
              throw new Error("2FA_CODE_EXPIRED");
            }
          } else {
            // 2FA is on but not set up in a way we can check
            throw new Error("INVALID_2FA_CODE");
          }

          await clearTwoFactorAttempts(user.id);
        }

        // Capture user-agent for later use in events.signIn
        const rawUA = (req as any)?.headers?.["user-agent"] as
          | string
          | undefined;
        if (rawUA) pendingLoginAgents.set(user.id, rawUA);

        return {
          id: user.id,
          email: user.email,
          name: user.name,
          role: user.role,
          accountType: user.accountType,
          isEmailVerified: user.isEmailVerified,
          image: user.image,
          preferredCurrency: user.preferredCurrency,
          country: user.country,
        };
      },
    }),
  ],

  session: {
    strategy: "jwt", // Using JWT for reliable session management
    maxAge: 30 * 24 * 60 * 60, // 30 days
    updateAge: 7 * 24 * 60 * 60, // Update session every 7 days (reduced from 24 hours)
  },
  cookies: {
    sessionToken: {
      name: `${process.env.NODE_ENV === "production" ? "__Secure-" : ""}next-auth.session-token`,
      options: {
        httpOnly: true,
        sameSite: "lax" as const,
        path: "/",
        secure: process.env.NODE_ENV === "production",
        // Don't set domain - allows cookies to work on localhost AND network IP
      },
    },
    callbackUrl: {
      name: `next-auth.callback-url`,
      options: {
        sameSite: "lax" as const,
        path: "/",
        secure: process.env.NODE_ENV === "production",
      },
    },
    csrfToken: {
      name: `next-auth.csrf-token`,
      options: {
        httpOnly: true,
        sameSite: "lax" as const,
        path: "/",
        secure: process.env.NODE_ENV === "production",
      },
    },
  },
  // Let NextAuth handle cookie names automatically based on environment
  // In production (HTTPS), it uses __Secure- prefix
  // In development (HTTP), it uses regular prefix
  callbacks: {
    async signIn({ user, account, profile }) {
      // For OAuth providers (Google, Facebook), ensure user exists in database
      if (account?.provider === "facebook" || account?.provider === "google") {
        try {
          const existingUser = await prisma.user.findUnique({
            where: { email: user.email! },
          });

          if (!existingUser) {
            // Create new user for OAuth login
            await prisma.user.create({
              data: {
                email: user.email!,
                name: user.name || "User",
                role: "USER",
                accountType: "INVESTOR",
                isEmailVerified: true, // Auto-verify OAuth users
                image: user.image,
              } as any,
            });
          } else if (!existingUser.role) {
            // Update existing user without role
            await prisma.user.update({
              where: { email: user.email! },
              data: {
                role: "USER",
                accountType: "INVESTOR",
                isEmailVerified: true,
              } as any,
            });
          }
        } catch (error) {
          return false;
        }
      }

      return true;
    },
    async jwt({ token, user, trigger, session }) {
      // On initial sign in (when user object is available from authorize)
      if (user) {
        // Fetch full user data from database
        const dbUser = await prisma.user.findUnique({
          where: { email: user.email! },
          select: {
            id: true,
            email: true,
            name: true,
            role: true,
            accountType: true,
            isEmailVerified: true,
            isVerified: true,
            image: true,
            preferredCurrency: true,
            country: true,
          },
        });

        if (dbUser) {
          token.id = dbUser.id;
          token.email = dbUser.email;
          token.name = dbUser.name;
          token.role = dbUser.role;
          token.accountType = dbUser.accountType;
          token.isEmailVerified = dbUser.isEmailVerified;
          token.isVerified = dbUser.isVerified;
          token.image = dbUser.image;
          token.preferredCurrency = dbUser.preferredCurrency;
          token.country = dbUser.country;
          token.lastUpdated = Date.now();
          token.signedInAt = Date.now();
        }
        // If dbUser not found, just return the existing token
      } else if (token.id) {
        // Auto-expire non-admin user sessions after 24 hours from sign-in
        const SESSION_MAX_AGE_MS = 24 * 60 * 60 * 1000; // 24 hours
        if (
          token.role !== "ADMIN" &&
          token.signedInAt &&
          Date.now() - (token.signedInAt as number) > SESSION_MAX_AGE_MS
        ) {
          // Invalidate the token - returning empty token forces sign-out
          return { ...token, id: "", role: "", _expired: true } as JWT;
        }
        // Refresh user data from DB periodically (every 7 days to reduce DB calls)
        const CACHE_DURATION = 7 * 24 * 60 * 60 * 1000; // 7 days
        const shouldRefresh =
          !token.lastUpdated ||
          Date.now() - (token.lastUpdated as number) > CACHE_DURATION;

        if (shouldRefresh || trigger === "update") {
          try {
            const dbUser = await prisma.user.findUnique({
              where: { id: token.id as string },
              select: {
                preferredCurrency: true,
                country: true,
                id: true,
                accountType: true,
                role: true,
                email: true,
                name: true,
                isEmailVerified: true,
                isVerified: true,
                image: true,
              },
            });
            if (dbUser) {
              token.id = dbUser.id;
              token.email = dbUser.email;
              token.name = dbUser.name;
              token.accountType = dbUser.accountType;
              token.role = dbUser.role;
              token.isEmailVerified = dbUser.isEmailVerified;
              token.isVerified = dbUser.isVerified;
              token.image = dbUser.image;
              token.preferredCurrency = dbUser.preferredCurrency;
              token.country = dbUser.country;
              token.lastUpdated = Date.now();
            }
          } catch (error) {
            // Continue with cached token data if DB is unreachable
          }
        }
      }
      return token;
    },
    async session({ session, token }) {
      // Don't create session if token is invalid or missing required data
      if (!token || !token.id || !token.email) {
        return session;
      }

      // Add user data from token to session
      if (session.user && token) {
        session.user.id = token.id as string;
        session.user.email = token.email as string;
        session.user.name = token.name as string;
        session.user.role = token.role as string;
        session.user.accountType = token.accountType as string | undefined;
        session.user.isEmailVerified = token.isEmailVerified as boolean;
        session.user.isVerified = token.isVerified as boolean;
        session.user.image = (token.image as string) ?? null;
        session.user.preferredCurrency = token.preferredCurrency as
          | string
          | undefined;
        session.user.country = token.country as string | undefined;
      }

      // Cap session expiry at 24 hours from sign-in for non-admin users
      if (token.role !== "ADMIN" && token.signedInAt) {
        const SESSION_MAX_AGE_MS = 24 * 60 * 60 * 1000; // 24 hours
        const expiresAt = (token.signedInAt as number) + SESSION_MAX_AGE_MS;
        session.expires = new Date(expiresAt).toISOString() as any;
      }
      return session;
    },
  },
  events: {
    async signIn({ user, isNewUser }) {
      // Only notify admins about USER logins (not admin logins, not new registrations)
      if (!user?.id || !user?.email || isNewUser) return;

      try {
        // Fetch the logging-in user's role and country from DB
        const dbUser = await prisma.user.findUnique({
          where: { id: user.id },
          select: { role: true, country: true, name: true, email: true },
        });

        // Skip admin/staff logins to avoid admin notification spam
        if (!dbUser || dbUser.role === "ADMIN" || dbUser.role === "STAFF_ADMIN")
          return;

        const loginTime = new Date().toLocaleString("en-US", {
          timeZone: "UTC",
          year: "numeric",
          month: "short",
          day: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
          timeZoneName: "short",
        });

        const locationLine = dbUser.country
          ? `\n\ud83c\udf0d Country: ${dbUser.country}`
          : "";

        // Device info from captured user-agent
        const rawUA = pendingLoginAgents.get(user.id) || "";
        pendingLoginAgents.delete(user.id);
        const deviceInfo = rawUA
          ? `\n\ud83d\udcbb Device: ${parseUserAgent(rawUA)}`
          : "";

        const admins = await prisma.user.findMany({
          where: { role: { in: ["ADMIN", "STAFF_ADMIN"] } },
          select: { id: true },
        });

        await Promise.all(
          admins.map((admin) =>
            prisma.notification.create({
              data: {
                id: generateId(),
                userId: admin.id,
                type: "INFO",
                title: "\ud83d\udd10 User Login",
                message: `"${dbUser.name || dbUser.email}" (${dbUser.email}) just logged in.\n\ud83d\udcc5 Time: ${loginTime}${locationLine}${deviceInfo}`,

                metadata: {
                  event: "user_login",
                  userEmail: dbUser.email,
                  userName: dbUser.name,
                  country: dbUser.country,
                  loginTime: new Date().toISOString(),
                },
              },
            }),
          ),
        );

        // Send push notifications to admins
        await Promise.all(
          admins.map((admin) =>
            sendPushNotification(
              admin.id,
              "\ud83d\udd10 User Login",
              `${dbUser.name || dbUser.email} just logged in${dbUser.country ? ` from ${dbUser.country}` : ""}`,
              { url: "/admin" },
            ),
          ),
        );
      } catch {
        // Silently fail — never block the login process
      }
    },
    async signOut({ token, session }) {
      // User signed out
    },
  },
  pages: {
    signIn: "/",
    signOut: "/", // Redirect directly to homepage on signout, no confirmation page
  },
  debug: false, // Disable debug logging to prevent _log endpoint spam
  logger: {
    error: () => {}, // Suppress error logs
    warn: () => {}, // Suppress warning logs
    debug: () => {}, // Suppress debug logs
  },
  secret: process.env.NEXTAUTH_SECRET,
};
