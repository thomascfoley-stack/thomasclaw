import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { useAuth } from "../providers/auth-provider";
import { TrpcProvider } from "../providers/trpc-provider";
import { useTheme } from "../theme/use-theme";
import { NotificationRouting } from "./notification-routing";

export function AppNavigator() {
  const { state } = useAuth();
  const theme = useTheme();

  if (state.status === "loading") {
    return (
      <View style={[styles.center, { backgroundColor: theme.background }]}>
        <ActivityIndicator color={theme.primary} />
      </View>
    );
  }

  const signedIn = state.status === "signed-in";
  // A new token means a new account or session: start from an empty cache.
  const cacheKey = signedIn ? state.token : "signed-out";

  return (
    <TrpcProvider key={cacheKey}>
      <StatusBar style="auto" />
      <NotificationRouting enabled={signedIn} />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: theme.background },
        }}
      >
        <Stack.Protected guard={signedIn}>
          <Stack.Screen name="(tabs)" />
        </Stack.Protected>
        <Stack.Protected guard={!signedIn}>
          <Stack.Screen name="sign-in" />
        </Stack.Protected>
      </Stack>
    </TrpcProvider>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
});
