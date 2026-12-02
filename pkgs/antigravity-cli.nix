{
  fetchurl,
  lib,
  stdenvNoCC,
}:

stdenvNoCC.mkDerivation {
  pname = "antigravity-cli";
  version = "1.5.25";

  src = fetchurl {
    url = "https://storage.googleapis.com/antigravity-public/antigravity-cli/1.5.25-4542227695927296/darwin-arm/cli_mac_arm64.tar.gz";
    hash = "sha512-4AdCa2ej+/8UvZVMEGHLg5syKVYnMaWkloRIvdz0powNbVXl7W3gu/BJZz4xpP07UFIoSLbgwUKZbteTUsLkCg==";
  };

  sourceRoot = ".";
  # Preserve the upstream macOS executable and its signature.
  dontFixup = true;

  installPhase = ''
    runHook preInstall

    install -Dm755 antigravity "$out/bin/agy"

    runHook postInstall
  '';

  meta = {
    description = "Google Antigravity CLI coding agent";
    homepage = "https://antigravity.google";
    license = lib.licenses.unfree;
    mainProgram = "agy";
    platforms = [ "aarch64-darwin" ];
    sourceProvenance = with lib.sourceTypes; [ binaryNativeCode ];
  };
}
