# Gallery map data

The globe uses Natural Earth 1:10m Admin 0 Countries and Admin 1 States and Provinces, version 5.1.1. The [country boundaries](https://www.naturalearthdata.com/downloads/10m-cultural-vectors/10m-admin-0-countries/) and [regional boundaries](https://www.naturalearthdata.com/downloads/10m-cultural-vectors/10m-admin-1-states-provinces/) are in the [public domain](https://www.naturalearthdata.com/about/terms-of-use/).

- `countries.json` contains the country and territory outlines.
- `regions/<country ID>.json` contains the detailed geometry for that map unit.
- `index.json` lists the names, IDs and interior focus points for all 256 map units and 4,579 selectable regions. Each `center` is a longitude, latitude pair in degrees. Each feature's `id` matches its catalog entry.

Regional IDs normally use the source's ISO 3166-2 field, such as `CN-AH` or `US-CA`. Where that field is missing, provisional or ambiguous, the catalog uses the source's Natural Earth identifier. Use the IDs in the catalog when creating albums.

The geography is a snapshot. Natural Earth uses different administrative groupings depending on the country and does not include every current subdivision. Here, Hong Kong (`CN-HK`) and Macao (`CN-MO`) are selectable at the SAR level within China. A map unit without regional geometry uses its own outline for its album. Unnamed regional features are left out of the catalog.

Shared province boundaries were simplified with Mapshaper's weighted Visvalingam algorithm, retaining 12% of removable points. Country outlines use a coarser overview, with small islands and coastlines retained where needed for region selection. Polygon exteriors are clockwise for D3's spherical projection. Focus points use Natural Earth's label coordinates where those fall inside the simplified feature, or an interior point otherwise.

The source archive SHA-256 hashes are `ce1ac7036499a0edd641fbc093cd209a98f96a49d2eca8480aaacad35138a7f6` for [countries](https://naturalearth.s3.amazonaws.com/10m_cultural/ne_10m_admin_0_countries.zip) and `efc59726337323058f9446210adc96673179cd344e053666ee3d28cb58ba2b05` for [regions](https://naturalearth.s3.amazonaws.com/10m_cultural/ne_10m_admin_1_states_provinces.zip).
