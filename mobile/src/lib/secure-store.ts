import * as SecureStore from "expo-secure-store";

// The session token is a bearer credential: it lives in the Keychain /
// Android Keystore through expo-secure-store, never in AsyncStorage.
const TOKEN_KEY = "thomasclaw.sessionToken";
const API_URL_KEY = "thomasclaw.apiUrl";

export function readToken(): Promise<string | null> {
  return SecureStore.getItemAsync(TOKEN_KEY);
}

export function writeToken(token: string): Promise<void> {
  return SecureStore.setItemAsync(TOKEN_KEY, token);
}

export function clearToken(): Promise<void> {
  return SecureStore.deleteItemAsync(TOKEN_KEY);
}

export function readApiUrl(): Promise<string | null> {
  return SecureStore.getItemAsync(API_URL_KEY);
}

export function writeApiUrl(apiUrl: string): Promise<void> {
  return SecureStore.setItemAsync(API_URL_KEY, apiUrl);
}

// The Expo push token this install registered, so turning push off (or
// signing out) can unregister exactly it.
const PUSH_TOKEN_KEY = "thomasclaw.pushToken";

export function readPushToken(): Promise<string | null> {
  return SecureStore.getItemAsync(PUSH_TOKEN_KEY);
}

export function writePushToken(token: string): Promise<void> {
  return SecureStore.setItemAsync(PUSH_TOKEN_KEY, token);
}

export function clearPushToken(): Promise<void> {
  return SecureStore.deleteItemAsync(PUSH_TOKEN_KEY);
}
