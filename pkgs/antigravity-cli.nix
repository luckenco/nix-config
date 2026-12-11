{
  fetchurl,
  lib,
  stdenvNoCC,
}:

stdenvNoCC.mkDerivation {
  pname = "antigravity-cli";
  version = "1.5.30";

  src = fetchurl {
    url = "https://storage.googleapis.com/antigravity-public/antigravity-cli/1.5.30-6546581994995712/darwin-arm/cli_mac_arm64.tar.gz";
    hash = "sha512-5vyyxFxz+zhl3X4VxBpC2TwtIBM92ZiZ9042n54lgKQM1CsjHAR5SOLUGu90AICKamS2UAKjIaWuMw9sZMA5xg==";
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
