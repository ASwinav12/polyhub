import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  const base = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";
  return {
    rules: [
      {
        userAgent: "*",
        allow: ["/", "/materials", "/question-papers", "/important-questions", "/videos", "/notifications"],
        disallow: ["/admin", "/dashboard", "/api", "/auth", "/community", "/doubts"],
      },
    ],
    sitemap: `${base}/sitemap.xml`,
  };
}
