{
  fetchurl,
  lib,
  stdenvNoCC,
}:

stdenvNoCC.mkDerivation {
  pname = "antigravity-cli";
  version = "1.5.20";

  src = fetchurl {
    url = "https://storage.googleapis.com/antigravity-public/antigravity-cli/1.5.20-6722198040346624/darwin-arm/cli_mac_arm64.tar.gz";
    hash = "sha512-BuhqbPbXojuBIoZ1YDvXVQvbXUkdePsBEA2tiICwfodDXED2Njmb80N6s3dxLV018YAEHHMkuKHEhgQo5gd5wA==";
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
