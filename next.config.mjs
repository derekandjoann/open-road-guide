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
      // Repeat pages joined to the live page (Dec 27, 2026).
      {
        source: '/poi/union-county-state-park',
        destination: '/poi/union-grove-state-park',
        permanent: true,
      },
      {
        source: '/poi/hobcaw-barony-south-carolina',
        destination: '/poi/hobcaw-barony',
        permanent: true,
      },
      {
        source: '/poi/wind-cave-visitor-center-hot-springs',
        destination: '/poi/wind-cave-national-park',
        permanent: true,
      },
      {
        source: '/poi/nicodemus',
        destination: '/poi/nicodemus-national-historic-site',
        permanent: true,
      },
      {
        source: '/poi/high-point-monument-high-point-state-park-nj',
        destination: '/poi/high-point-state-park',
        permanent: true,
      },
      {
        source: '/poi/mackinac-island-fudge',
        destination: '/poi/mackinac-island',
        permanent: true,
      },
      {
        source: '/poi/mackinac-bridge-walk',
        destination: '/poi/mackinac-bridge',
        permanent: true,
      },
      {
        source: '/poi/indianapolis-motor-speedway-brickyard-400',
        destination: '/poi/indianapolis-motor-speedway',
        permanent: true,
      },
      {
        source: '/poi/illinois-and-michigan-canal-state-trail',
        destination: '/poi/illinois-and-michigan-canal',
        permanent: true,
      },
      {
        source: '/poi/turkey-run-inn',
        destination: '/poi/turkey-run-state-park-sugar-creek-ravines-parke-county',
        permanent: true,
      },
      {
        source: '/poi/auburn-cord-duesenberg-festival',
        destination: '/poi/auburn-cord-duesenberg-automobile-museum-auburn',
        permanent: true,
      },
      {
        source: '/poi/sioux-falls-greenway',
        destination: '/poi/sioux-falls',
        permanent: true,
      },
      {
        source: '/poi/spearfish-city-park',
        destination: '/poi/spearfish',
        permanent: true,
      },
    ];
  },
};

export default nextConfig;
