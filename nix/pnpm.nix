/**
  Exact pnpm for the dev shell, matching `package.json#packageManager`.

  nixpkgs lags behind the pinned pnpm release, and pnpm's own version switching
  would download a second copy at runtime, so this fetches the published npm
  wrapper plus its native executable for the current platform. Bump `version`
  together with `package.json#packageManager` and refresh the hashes
  (`nix store prefetch-file <url>`).
*/
{ pkgs }:
let
  inherit (pkgs) lib;
  version = "12.17.0";
  inherit (pkgs.stdenv.hostPlatform) system isLinux;

  targets = {
    x86_64-linux = {
      name = "linux-x64";
      hash = "sha256-bBxx0A+Cdl2PdIjfbRqUUz/RrV1HyG2kEhGx2hCTydQ=";
    };
    aarch64-linux = {
      name = "linux-arm64";
      hash = "sha256-AX4CZKrDqVXjTYL12UwQBQSnkcDdOH8RG3qYQCQRXVA=";
    };
    x86_64-darwin = {
      name = "darwin-x64";
      hash = "sha256-pR0a55KsW69RsLTow60ek8fhNiqY/ns0M2dGYSCF/wE=";
    };
    aarch64-darwin = {
      name = "darwin-arm64";
      hash = "sha256-f5Icd5f5San8n6x41r52coEgfJGo1M8MLZxy7K6wpXI=";
    };
  };
  target =
    targets.${system} or (throw "nix/pnpm.nix: pnpm ${version} has no native binary for ${system}");

  wrapperSrc = pkgs.fetchurl {
    url = "https://registry.npmjs.org/pnpm/-/pnpm-${version}.tgz";
    hash = "sha256-bXduKFGH+eM02IJsxaiOguQWBjRfGWpak/RAO9MyVT4=";
  };
  exeSrc = pkgs.fetchurl {
    url = "https://registry.npmjs.org/@pnpm/exe.${target.name}/-/exe.${target.name}-${version}.tgz";
    inherit (target) hash;
  };
in
pkgs.stdenvNoCC.mkDerivation {
  pname = "pnpm";
  inherit version;
  dontUnpack = true;

  nativeBuildInputs = [ pkgs.makeWrapper ] ++ lib.optional isLinux pkgs.autoPatchelfHook;
  buildInputs = lib.optional isLinux (lib.getLib pkgs.stdenv.cc.cc);

  installPhase = ''
    runHook preInstall

    wrapper=$out/libexec/pnpm
    mkdir -p "$wrapper"
    tar -xzf ${wrapperSrc} -C "$wrapper" --strip-components=1

    # The published `pnpm` file is a placeholder that upstream's preinstall
    # replaces with the native binary; do that replacement here.
    rm "$wrapper/pnpm"
    tar -xzf ${exeSrc} -C "$wrapper" --strip-components=1 package/pnpm
    chmod +x "$wrapper/pnpm"
    mkdir -p "$wrapper/node_modules/@pnpm/exe.${target.name}"
    ln -s ../../../pnpm "$wrapper/node_modules/@pnpm/exe.${target.name}/pnpm"

    # This already is the workspace's exact pnpm: never bootstrap another copy.
    for bin in pnpm pn; do
      makeWrapper "$wrapper/pnpm" "$out/bin/$bin" --set pnpm_config_pm_on_fail ignore
    done
    for bin in pnpx pnx; do
      makeWrapper "$wrapper/pnpm" "$out/bin/$bin" --set pnpm_config_pm_on_fail ignore --add-flags dlx
    done

    runHook postInstall
  '';

  meta = {
    description = "Fast, disk space efficient package manager";
    homepage = "https://pnpm.io";
    license = lib.licenses.mit;
    mainProgram = "pnpm";
    platforms = builtins.attrNames targets;
  };
}
