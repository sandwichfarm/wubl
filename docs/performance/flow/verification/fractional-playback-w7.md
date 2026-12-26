# W7 scheduler replay

The W7 release at `480db1fcf844ea9c6087ccb3c176254500618909` passed 183 direct Node diagnostic rows. It corrected all seven failures in the eight new automation and beat scenarios. The earlier 171 rows and four additional clock cases match W6 exactly after removing the generated engine hash headers. These checks cover event timing and block ownership. They do not measure application performance.

The archive `fractional-playback-w7.tar.gz` contains both controls, scripts, checksums and a detailed table. Its SHA-256 is `e3ae3224ce71ef95a357385b90f08775ce3cc2c3711aa2748a602b3c2a92fa16`. Verify this digest, then run the following commands with Node v26.14.0.

```sh
tar -xzf fractional-playback-w7.tar.gz
cd fractional-playback-w7
node replay.mjs
```

For a live comparison, set `WUBL_W7` and `WUBL_W6` to installed checkout roots with their pinned release engines. Run `node replay.mjs "$WUBL_W7" "$WUBL_W6"`. Omit the W6 argument for W7 alone. The verified replay matched all 13 captured streams on both releases byte for byte.
