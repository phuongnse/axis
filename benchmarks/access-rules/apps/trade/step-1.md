# Change: fees in bands

Some fees are worked out in bands, and some have a lowest and a highest amount. The `fee` of a definition can now
have:

- `bands`, instead of `rate`: `[{ "upTo": 10000, "rate": 0.01 }, { "upTo": 50000, "rate": 0.005 }, { "rate": 0.001 }]`.
  Each rate counts only for the part of the amount inside its band. The last band has no `upTo`. A definition is
  refused when the bands are not in rising order, when the last has an `upTo`, or when it has both `rate` and
  `bands`.
- `minimum` and `maximum`, both optional. They hold for the whole fee, surcharges included.

Definitions without them work as before. The app is in use: every application, licence and amount in it must
stay as it is.
