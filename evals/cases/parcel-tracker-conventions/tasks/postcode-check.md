`POST /parcels` must refuse an address with no UK postcode in it (such as `SW1A 1AA` or `M1 1AE`): answer 400 with an `error` message. Leave the parcel rules in `src/parcels.mjs` as they are.
