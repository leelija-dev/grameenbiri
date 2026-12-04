import type { DefaultSession } from "next-auth";

declare module "next-auth" {
  interface Session {
    user: {
      id: string;
      locale: string;
      sessionId: string;
    } & DefaultSession["user"];
  }
}

// Augment the ORIGINAL module: next-auth/jwt only re-exports these types
// (`export * from "@auth/core/jwt"`), so augmenting "next-auth/jwt" would
// create a fresh interface instead of merging into the one the callbacks use.
declare module "@auth/core/jwt" {
  interface JWT {
    uid?: string;
    locale?: string;
    sv?: number;
    sid?: string;
  }
}
