import type { Metadata } from "next";
import { DeviceApproval } from "./_components/device-approval";

export const metadata: Metadata = { title: "Approve a device" };

// Where the native app sends the user to approve its sign-in (Better Auth's
// device flow). Inside (authenticated), so a signed-out visitor signs in
// first and comes back with the code still in the URL.
export default async function DevicePage({
  searchParams,
}: {
  searchParams: Promise<{ user_code?: string }>;
}) {
  const { user_code: userCode } = await searchParams;
  return (
    <main className="flex min-h-dvh items-start justify-center p-4 pt-12 md:items-center md:pt-4">
      <DeviceApproval initialCode={userCode ?? ""} />
    </main>
  );
}
