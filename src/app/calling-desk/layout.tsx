import type { Metadata } from "next";
import { ToastProvider } from "@/components/desk/ui";

// The Calling Desk: cold outreach prospects, their touches and calls, and the Visibility Sessions
// callers ask for. Its own app beside DSS HQ, with the same accounts and roles.

export const metadata: Metadata = {
  title: "Calling Desk · Digital Savvy Studios",
  robots: { index: false, follow: false },
};

export default function CallingDeskLayout({ children }: LayoutProps<"/calling-desk">) {
  return (
    <div className="min-h-dvh bg-cream">
      <ToastProvider>{children}</ToastProvider>
    </div>
  );
}
