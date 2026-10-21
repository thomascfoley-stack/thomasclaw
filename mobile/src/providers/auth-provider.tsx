import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { DEFAULT_API_URL, normalizeApiUrl } from "../lib/api-url";
import {
  fetchSessionUser,
  revokeSession,
  type SessionUser,
} from "../lib/auth-api";
import {
  clearToken,
  readApiUrl,
  readToken,
  writeApiUrl,
  writeToken,
} from "../lib/secure-store";

type AuthState =
  | { status: "loading" }
  | { status: "signed-out" }
  // user is null when the session couldn't be checked (offline): the token
  // is kept and the first authenticated call decides.
  | { status: "signed-in"; token: string; user: SessionUser | null };

interface AuthContextValue {
  state: AuthState;
  apiUrl: string;
  setApiUrl: (input: string) => Promise<boolean>;
  completeSignIn: (token: string) => Promise<void>;
  signOut: () => Promise<void>;
  // A call came back UNAUTHORIZED: drop the dead token locally.
  forgetSession: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const BUILD_API_URL =
  normalizeApiUrl(process.env.EXPO_PUBLIC_API_URL ?? "") ?? DEFAULT_API_URL;

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: "loading" });
  const [apiUrl, setApiUrlState] = useState(BUILD_API_URL);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const storedUrl = normalizeApiUrl((await readApiUrl()) ?? "");
      const url = storedUrl ?? BUILD_API_URL;
      const token = await readToken();
      if (cancelled) return;
      setApiUrlState(url);
      if (!token) {
        setState({ status: "signed-out" });
        return;
      }
      try {
        const user = await fetchSessionUser(url, token);
        if (cancelled) return;
        if (user) {
          setState({ status: "signed-in", token, user });
        } else {
          await clearToken();
          setState({ status: "signed-out" });
        }
      } catch {
        if (!cancelled) setState({ status: "signed-in", token, user: null });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const setApiUrl = useCallback(async (input: string) => {
    const url = normalizeApiUrl(input);
    if (!url) return false;
    await writeApiUrl(url);
    setApiUrlState(url);
    return true;
  }, []);

  const completeSignIn = useCallback(
    async (token: string) => {
      await writeToken(token);
      const user = await fetchSessionUser(apiUrl, token).catch(() => null);
      setState({ status: "signed-in", token, user });
    },
    [apiUrl],
  );

  const forgetSession = useCallback(async () => {
    await clearToken();
    setState({ status: "signed-out" });
  }, []);

  const signOut = useCallback(async () => {
    if (state.status === "signed-in") {
      await revokeSession(apiUrl, state.token);
    }
    await forgetSession();
  }, [apiUrl, forgetSession, state]);

  const value = useMemo(
    () => ({
      state,
      apiUrl,
      setApiUrl,
      completeSignIn,
      signOut,
      forgetSession,
    }),
    [state, apiUrl, setApiUrl, completeSignIn, signOut, forgetSession],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used inside AuthProvider");
  return value;
}
