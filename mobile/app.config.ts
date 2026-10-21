import type { ExpoConfig } from "expo/config";

// Placeholder identifiers: change them before the first store build if the
// owner's Apple/Google accounts use a different reverse-DNS prefix. Changing
// them after a store release creates a new app listing.
const BUNDLE_ID = "com.hydradb.thomasclaw";

// `eas init` writes the project id; EAS_PROJECT_ID lets CI or a self-hoster
// supply it without editing this file. Push tokens need it.
const easProjectId = process.env.EAS_PROJECT_ID;

// Android push tokens need Firebase in the app. Upload google-services.json
// as an EAS "file" environment variable named GOOGLE_SERVICES_JSON; EAS
// passes its path here. Without it the Android build works, push doesn't.
const googleServicesFile = process.env.GOOGLE_SERVICES_JSON;

const config: ExpoConfig = {
  name: "ThomasClaw",
  slug: "thomasclaw",
  scheme: "thomasclaw",
  version: "0.1.0",
  orientation: "portrait",
  platforms: ["ios", "android"],
  icon: "./assets/icon.png",
  userInterfaceStyle: "automatic",
  ios: {
    bundleIdentifier: BUNDLE_ID,
    supportsTablet: false,
    infoPlist: {
      ITSAppUsesNonExemptEncryption: false,
    },
  },
  android: {
    package: BUNDLE_ID,
    ...(googleServicesFile ? { googleServicesFile } : {}),
    adaptiveIcon: {
      foregroundImage: "./assets/adaptive-icon.png",
      backgroundColor: "#ffffff",
    },
  },
  plugins: [
    "expo-router",
    "expo-secure-store",
    "expo-web-browser",
    "expo-status-bar",
    [
      "expo-notifications",
      {
        color: "#7c5cff",
      },
    ],
  ],
  experiments: {
    typedRoutes: true,
  },
  extra: {
    ...(easProjectId ? { eas: { projectId: easProjectId } } : {}),
  },
};

export default config;
