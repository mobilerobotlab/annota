import crypto from "node:crypto";
import path from "node:path";
import { badRequest, readJson, writeJson } from "../util.js";

/**
 * Google OAuth 2.0 for installed apps (loopback redirect + PKCE), without extra dependencies.
 *
 * Every team member signs in with their own Google account. The OAuth client (id + secret of a "Desktop app" client
 * from Google Cloud Console) can be shared by the team; it is stored in data/secrets/google.json or read from the
 * GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET environment variables. Tokens never leave this machine.
 */
const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
// full Drive scope: needed to open a project folder that a teammate created and shared
export const SCOPES = ["https://www.googleapis.com/auth/drive", "openid", "email", "profile"];

export class GoogleAuth {
  constructor(dataDir, fetchImpl = globalThis.fetch) {
    this.file = path.join(dataDir, "secrets", "google.json");
    this.fetch = fetchImpl;
    this.pendingLogins = new Map(); // state -> { verifier, redirectUri, at }
  }

  async read() {
    const s = await readJson(this.file, {});
    return {
      clientId: s.clientId || process.env.GOOGLE_CLIENT_ID || "",
      clientSecret: s.clientSecret || process.env.GOOGLE_CLIENT_SECRET || "",
      tokens: s.tokens || null,
      email: s.email || null,
      name: s.name || null,
      _raw: s,
    };
  }

  async write(patch) {
    const { _raw } = await this.read();
    await writeJson(this.file, { ..._raw, ...patch });
  }

  async status() {
    const s = await this.read();
    return {
      configured: !!(s.clientId && s.clientSecret),
      clientId: s.clientId ? `${s.clientId.slice(0, 12)}…` : "",
      connected: !!s.tokens?.refresh_token,
      email: s.email,
      name: s.name,
    };
  }

  async setClient({ clientId, clientSecret }) {
    if (!clientId || !clientSecret) throw badRequest("client id and client secret are required");
    await this.write({ clientId: clientId.trim(), clientSecret: clientSecret.trim(), tokens: null, email: null });
  }

  async authUrl(redirectUri) {
    const s = await this.read();
    if (!s.clientId) throw badRequest("set the Google OAuth client id and secret first");
    const verifier = crypto.randomBytes(48).toString("base64url");
    const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
    const state = crypto.randomBytes(16).toString("hex");
    this.pendingLogins.set(state, { verifier, redirectUri, at: Date.now() });
    for (const [k, v] of this.pendingLogins) if (Date.now() - v.at > 15 * 60_000) this.pendingLogins.delete(k);
    const q = new URLSearchParams({
      client_id: s.clientId,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: SCOPES.join(" "),
      access_type: "offline",
      prompt: "consent",
      state,
      code_challenge: challenge,
      code_challenge_method: "S256",
    });
    return `${AUTH_URL}?${q}`;
  }

  async handleCallback({ code, state, error }) {
    if (error) throw badRequest(`Google sign-in failed: ${error}`);
    const login = this.pendingLogins.get(state);
    if (!login) throw badRequest("sign-in expired or was started elsewhere; try again");
    this.pendingLogins.delete(state);
    const s = await this.read();
    const tokens = await this.tokenRequest({
      grant_type: "authorization_code",
      code,
      redirect_uri: login.redirectUri,
      client_id: s.clientId,
      client_secret: s.clientSecret,
      code_verifier: login.verifier,
    });
    const profile = decodeIdToken(tokens.id_token);
    await this.write({ tokens: withExpiry(tokens), email: profile.email || null, name: profile.name || null });
    return { email: profile.email, name: profile.name };
  }

  async tokenRequest(params) {
    const res = await this.fetch(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(params),
    });
    const json = await res.json();
    if (!res.ok) throw badRequest(`Google token request failed: ${json.error_description || json.error || res.status}`);
    return json;
  }

  /** A valid access token, refreshed when it is about to expire. */
  async accessToken() {
    const s = await this.read();
    if (!s.tokens?.refresh_token) throw badRequest("not signed in to Google Drive");
    if (s.tokens.access_token && s.tokens.expires_at > Date.now() + 60_000) return s.tokens.access_token;
    const fresh = await this.tokenRequest({
      grant_type: "refresh_token",
      refresh_token: s.tokens.refresh_token,
      client_id: s.clientId,
      client_secret: s.clientSecret,
    });
    const tokens = { ...s.tokens, ...withExpiry(fresh) };
    await this.write({ tokens });
    return tokens.access_token;
  }

  async disconnect() {
    const s = await this.read();
    if (s.tokens?.refresh_token) {
      await this.fetch(`${REVOKE_URL}?token=${encodeURIComponent(s.tokens.refresh_token)}`, { method: "POST" }).catch(() => {});
    }
    await this.write({ tokens: null, email: null, name: null });
  }
}

const withExpiry = (t) => ({ ...t, expires_at: Date.now() + (t.expires_in || 3600) * 1000 });

function decodeIdToken(jwt) {
  try {
    return JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString("utf8"));
  } catch {
    return {};
  }
}
