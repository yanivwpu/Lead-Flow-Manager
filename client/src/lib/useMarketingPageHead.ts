import { useLayoutEffect } from "react";

// The initial HTML supplies SEO tags before React runs. Once Helmet owns these
// fields, remove the unmanaged copies so crawlers see a single canonical cluster.
const REPLACED_TAGS = [
  'link[rel="canonical"]',
  'link[rel="alternate"][hreflang]',
  'meta[name="description"]',
  'meta[name="keywords"]',
  'meta[property="og:title"]',
  'meta[property="og:description"]',
  'meta[property="og:url"]',
  'meta[property="og:locale"]',
  'meta[property="og:type"]',
  'meta[property="og:image"]',
  'meta[property="og:image:alt"]',
  'meta[name="twitter:card"]',
  'meta[name="twitter:title"]',
  'meta[name="twitter:description"]',
  'meta[name="twitter:image"]',
  'meta[name="twitter:image:alt"]',
].map((selector) => `${selector}:not([data-react-helmet])`).join(",");

export function useMarketingPageHead() {
  useLayoutEffect(() => {
    document.head.querySelectorAll(REPLACED_TAGS).forEach((tag) => tag.remove());
  }, []);
}
