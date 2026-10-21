import { SafeAreaProvider } from "react-native-safe-area-context";
import { AppNavigator } from "../components/app-navigator";
import { installNotificationHandler } from "../lib/push";
import { AuthProvider } from "../providers/auth-provider";

installNotificationHandler();

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <AuthProvider>
        <AppNavigator />
      </AuthProvider>
    </SafeAreaProvider>
  );
}
