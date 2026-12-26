# Editor clocks and physical memory

The replay sources ship compressed alongside their input digests. This keeps the diagnostic tools separate from the product build. Run these steps from this directory. The working copy is disposable.

```sh
set -eu
shasum -a 256 -c SHA256SUMS
d=$(mktemp -d)
cp -R .. "$d/clocks"
cd "$d/clocks/replay"
gunzip *.mjs.gz
mv instructions.md README.md
mv original.sha256 SHA256SUMS
shasum -a 256 -c SHA256SUMS
```

Continue with the [original replay instructions](instructions.md) from the extracted copy. The uncompressed source checksum file has SHA-256 `12a422fa31e15ab77f4b8ce227268f0002af9bbe3c80048b5c28708a62d9f49c`. Both timing plans are retained verbatim.
