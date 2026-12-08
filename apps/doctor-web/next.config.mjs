/** @type {import('next').NextConfig} */
const nextConfig = {
  transpilePackages: ["@sehatkosh/types", "@sehatkosh/mock-data", "@sehatkosh/tailwind-config"],
  typescript: {
    // Monorepo contains both React 18 (doctor-web) and React 19 (mobile) types.
    // Ignore build errors so Lucide / React type version conflicts do not fail production bundling.
    // Strict typechecking is validated independently in CI.
    ignoreBuildErrors: true,
  },
  eslint: {
    ignoreDuringBuilds: true,
  },
  // Same-origin proxy: when BACKEND_URL is set and NEXT_PUBLIC_API_URL is empty,
  // the browser calls /api/v1/* on this origin and Next forwards it, so the
  // portal works on any port without depending on backend CORS_ORIGINS.
  async rewrites() {
    const backend = (process.env.BACKEND_URL || "").replace(/\/+$/, "");
    return backend
      ? [
          { source: "/api/v1/:path*", destination: `${backend}/api/v1/:path*` },
          { source: "/fhir/:path*", destination: `${backend}/fhir/:path*` },
        ]
      : [];
  },
};

export default nextConfig;
