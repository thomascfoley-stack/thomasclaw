import * as WebBrowser from "expo-web-browser";
import { useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Notice } from "../components/notice";
import { PrimaryButton } from "../components/primary-button";
import { pollDeviceToken, requestDeviceCode } from "../lib/auth-api";
import {
  decidePoll,
  formatUserCode,
  verificationUrl,
} from "../lib/device-flow";
import { useAuth } from "../providers/auth-provider";
import { MIN_TOUCH, radius, spacing } from "../theme/tokens";
import { useTheme } from "../theme/use-theme";

// The server's interval is a minimum; polling a little later avoids a
// slow_down caused by network jitter.
const POLL_MARGIN_MS = 500;

interface PendingSignIn {
  deviceCode: string;
  userCode: string;
  intervalMs: number;
  expiresAt: number;
}

export default function SignInScreen() {
  const theme = useTheme();
  const { apiUrl, setApiUrl, completeSignIn } = useAuth();
  const [pending, setPending] = useState<PendingSignIn | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editingServer, setEditingServer] = useState(false);
  const [serverInput, setServerInput] = useState(apiUrl);

  useEffect(() => {
    if (!pending) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const poll = async (intervalMs: number) => {
      if (cancelled) return;
      if (Date.now() > pending.expiresAt) {
        setPending(null);
        setError("That code expired. Start sign-in again.");
        return;
      }
      let decision;
      try {
        const { status, body } = await pollDeviceToken(
          apiUrl,
          pending.deviceCode,
        );
        decision = decidePoll(status, body, intervalMs);
      } catch {
        // A dropped request is not an answer: try again on the next tick.
        decision = { kind: "wait" as const, intervalMs };
      }
      if (cancelled) return;
      if (decision.kind === "signed-in") {
        void WebBrowser.dismissBrowser();
        await completeSignIn(decision.token);
        return;
      }
      if (decision.kind === "stop") {
        setPending(null);
        setError(decision.message);
        return;
      }
      const next = decision.intervalMs;
      timer = setTimeout(() => void poll(next), next + POLL_MARGIN_MS);
    };

    timer = setTimeout(
      () => void poll(pending.intervalMs),
      pending.intervalMs + POLL_MARGIN_MS,
    );
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [pending, apiUrl, completeSignIn]);

  const openApproval = async (userCode: string) => {
    await WebBrowser.openBrowserAsync(verificationUrl(apiUrl, userCode));
  };

  const start = async () => {
    setError(null);
    setStarting(true);
    try {
      const code = await requestDeviceCode(apiUrl);
      setPending({
        deviceCode: code.device_code,
        userCode: code.user_code,
        intervalMs: code.interval * 1000,
        expiresAt: Date.now() + code.expires_in * 1000,
      });
      await openApproval(code.user_code);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't start sign-in.");
    } finally {
      setStarting(false);
    }
  };

  const saveServer = async () => {
    const ok = await setApiUrl(serverInput);
    if (!ok) {
      setError("Enter an https:// address (http only on your local network).");
      return;
    }
    setError(null);
    setEditingServer(false);
  };

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: theme.background }]}>
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        <Text style={[styles.title, { color: theme.foreground }]}>
          ThomasClaw
        </Text>
        <Text style={[styles.body, { color: theme.mutedForeground }]}>
          Sign in on the web, then approve this phone. Your password or Google
          sign-in never passes through the app.
        </Text>

        {pending ? (
          <View
            style={[
              styles.codeCard,
              { backgroundColor: theme.card, borderColor: theme.border },
            ]}
          >
            <Text style={[styles.label, { color: theme.mutedForeground }]}>
              Check that the web page shows this code, then tap Approve:
            </Text>
            <Text
              accessibilityLabel={`Code ${pending.userCode.split("").join(" ")}`}
              selectable
              style={[styles.code, { color: theme.foreground }]}
            >
              {formatUserCode(pending.userCode)}
            </Text>
            <PrimaryButton
              label="Open the approval page"
              onPress={() => void openApproval(pending.userCode)}
            />
            <PrimaryButton
              label="Cancel"
              variant="secondary"
              onPress={() => setPending(null)}
            />
          </View>
        ) : (
          <PrimaryButton
            label="Sign in with your browser"
            loading={starting}
            onPress={() => void start()}
          />
        )}

        {error ? <Notice message={error} tone="error" /> : null}

        <View style={styles.server}>
          {editingServer ? (
            <>
              <TextInput
                accessibilityLabel="Server address"
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                onChangeText={setServerInput}
                onSubmitEditing={() => void saveServer()}
                placeholder="https://claw.example.com"
                placeholderTextColor={theme.mutedForeground}
                style={[
                  styles.input,
                  {
                    color: theme.foreground,
                    backgroundColor: theme.muted,
                    borderColor: theme.border,
                  },
                ]}
                value={serverInput}
              />
              <PrimaryButton
                label="Use this server"
                onPress={() => void saveServer()}
              />
            </>
          ) : (
            <>
              <Text style={[styles.label, { color: theme.mutedForeground }]}>
                Server: {apiUrl}
              </Text>
              {pending ? null : (
                <PrimaryButton
                  label="Use another server"
                  variant="secondary"
                  onPress={() => {
                    setServerInput(apiUrl);
                    setEditingServer(true);
                  }}
                />
              )}
            </>
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  content: { padding: spacing.xl, gap: spacing.lg },
  title: { fontSize: 30, fontWeight: "700" },
  body: { fontSize: 16, lineHeight: 22 },
  label: { fontSize: 14, lineHeight: 20 },
  codeCard: {
    gap: spacing.md,
    padding: spacing.lg,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
  },
  code: {
    fontSize: 34,
    fontWeight: "700",
    letterSpacing: 4,
    textAlign: "center",
    fontVariant: ["tabular-nums"],
  },
  server: { gap: spacing.sm, marginTop: spacing.lg },
  input: {
    minHeight: MIN_TOUCH,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    fontSize: 16,
  },
});
