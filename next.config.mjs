/** @type {import('next').NextConfig} */
const nextConfig = {
  // Permanent redirects for places that were published twice and merged
  // into one page (Dec 13, 2026). Add new pairs to this list the same way.
  async redirects() {
    return [
      { source: '/poi/chasm-falls-rmnp', destination: '/poi/chasm-falls', permanent: true },
      { source: '/poi/dinosaur-hill-fruita', destination: '/poi/dinosaur-hill', permanent: true },
      {
        source: '/poi/summit-lake-park-denver-mountain-parks',
        destination: '/poi/summit-lake-park',
        permanent: true,
      },
    ];
  },
};

export default nextConfig;
