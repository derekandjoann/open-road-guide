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
      // Town pages that repeated a written town guide (Dec 29, 2026).
      { source: '/poi/abilene', destination: '/town/texas/abilene', permanent: true },
      { source: '/poi/amarillo-texas', destination: '/town/texas/amarillo', permanent: true },
      { source: '/poi/boerne', destination: '/town/texas/boerne', permanent: true },
      { source: '/poi/bowling-green-kentucky', destination: '/town/kentucky/bowling-green', permanent: true },
      { source: '/poi/charleston-west-virginia', destination: '/town/west-virginia/charleston', permanent: true },
      { source: '/poi/charlotte-north-carolina', destination: '/town/north-carolina/charlotte', permanent: true },
      { source: '/poi/charlottesville', destination: '/town/virginia/charlottesville', permanent: true },
      { source: '/poi/clarksville', destination: '/town/tennessee/clarksville', permanent: true },
      { source: '/poi/columbus-mississippi', destination: '/town/mississippi/columbus', permanent: true },
      { source: '/poi/del-rio', destination: '/town/texas/del-rio', permanent: true },
      { source: '/poi/fayetteville-north-carolina', destination: '/town/north-carolina/fayetteville', permanent: true },
      { source: '/poi/frankfort-kentucky', destination: '/town/kentucky/frankfort', permanent: true },
      { source: '/poi/georgetown-texas', destination: '/town/texas/georgetown', permanent: true },
      { source: '/poi/gonzales', destination: '/town/texas/gonzales', permanent: true },
      { source: '/poi/huntsville-texas', destination: '/town/texas/huntsville', permanent: true },
      { source: '/poi/jackson-tennessee', destination: '/town/tennessee/jackson', permanent: true },
      { source: '/poi/johnson-city', destination: '/town/tennessee/johnson-city', permanent: true },
      { source: '/poi/junction', destination: '/town/texas/junction', permanent: true },
      { source: '/poi/kerrville-texas', destination: '/town/texas/kerrville', permanent: true },
      { source: '/poi/laredo', destination: '/town/texas/laredo', permanent: true },
      { source: '/poi/marshall', destination: '/town/texas/marshall', permanent: true },
      { source: '/poi/mckinney', destination: '/town/texas/mckinney', permanent: true },
      { source: '/poi/midland', destination: '/town/texas/midland', permanent: true },
      { source: '/poi/mobile', destination: '/town/alabama/mobile', permanent: true },
      { source: '/poi/montgomery', destination: '/town/alabama/montgomery', permanent: true },
      { source: '/poi/murfreesboro-tennessee', destination: '/town/tennessee/murfreesboro', permanent: true },
      { source: '/poi/new-braunfels-texas', destination: '/town/texas/new-braunfels', permanent: true },
      { source: '/poi/new-iberia', destination: '/town/louisiana/new-iberia', permanent: true },
      { source: '/poi/new-orleans', destination: '/town/louisiana/new-orleans', permanent: true },
      { source: '/poi/odessa-texas', destination: '/town/texas/odessa', permanent: true },
      { source: '/poi/paducah', destination: '/town/kentucky/paducah', permanent: true },
      { source: '/poi/port-lavaca', destination: '/town/texas/port-lavaca', permanent: true },
      { source: '/poi/prattville', destination: '/town/alabama/prattville', permanent: true },
      { source: '/poi/san-angelo', destination: '/town/texas/san-angelo', permanent: true },
      { source: '/poi/san-marcos', destination: '/town/texas/san-marcos', permanent: true },
      { source: '/poi/st-martinville-louisiana', destination: '/town/louisiana/st-martinville', permanent: true },
      { source: '/poi/tyler', destination: '/town/texas/tyler', permanent: true },
      { source: '/poi/uvalde', destination: '/town/texas/uvalde', permanent: true },
      { source: '/poi/victoria', destination: '/town/texas/victoria', permanent: true },
    ];
  },
};

export default nextConfig;
