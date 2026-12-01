{ bun, fetchurl }:

# Keep nixpkgs' packaging and Darwin fixups, but track upstream releases.
bun.overrideAttrs (final: {
  version = "1.4.5";
  src = fetchurl {
    url = "https://github.com/oven-sh/bun/releases/download/bun-v${final.version}/bun-darwin-aarch64.zip";
    hash = "sha256-tda8LhPK8U5XyJZh6J79Bz/xYWW0G/5DiCYWQQYJzRA=";
  };
})
