"use client";

import { usePathname } from "next/navigation";
import Script from "next/script";

const GA_MEASUREMENT_ID = "G-4864WG85RQ";
const GTM_CONTAINER_ID = "GTM-TJ36RQ5D";

/**
 * Loads Google Tag Manager and the Google Analytics tag everywhere except the admin desk,
 * so internal use stays out of the numbers. Both share one dataLayer set up below.
 */
export function GoogleAnalytics() {
  const pathname = usePathname();
  if (pathname.startsWith("/admin")) return null;

  return (
    <>
      <Script
        src={`https://www.googletagmanager.com/gtm.js?id=${GTM_CONTAINER_ID}`}
        strategy="afterInteractive"
      />
      <Script
        src={`https://www.googletagmanager.com/gtag/js?id=${GA_MEASUREMENT_ID}`}
        strategy="afterInteractive"
      />
      <Script id="google-analytics" strategy="afterInteractive">
        {`
          window.dataLayer = window.dataLayer || [];
          function gtag(){dataLayer.push(arguments);}
          gtag('js', new Date());
          gtag('config', '${GA_MEASUREMENT_ID}');
        `}
      </Script>
    </>
  );
}
