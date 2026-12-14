{
  description = "macOS development configuration";

  nixConfig = {
    experimental-features = [
      "flakes"
      "nix-command"
    ];
    warn-dirty = false;
  };

  inputs = {
    nixpkgs.url = "github:nixos/nixpkgs/nixpkgs-unstable";

    nix-darwin = {
      url = "github:nix-darwin/nix-darwin/master";
      inputs.nixpkgs.follows = "nixpkgs";
    };

    home-manager = {
      url = "github:nix-community/home-manager/master";
      inputs.nixpkgs.follows = "nixpkgs";
    };

    aranet-monitor = {
      url = "github:luckenco/aranet-monitor";
      inputs.nixpkgs.follows = "nixpkgs";
    };

    # Homebrew management
    brew-src = {
      url = "github:Homebrew/brew";
      flake = false;
    };
    nix-homebrew = {
      url = "github:zhaofengli/nix-homebrew";
      inputs.brew-src.follows = "brew-src";
    };
    homebrew-core = {
      url = "github:homebrew/homebrew-core";
      flake = false;
    };
    homebrew-cask = {
      url = "github:homebrew/homebrew-cask";
      flake = false;
    };
    planetscale-tap = {
      url = "github:planetscale/homebrew-tap";
      flake = false;
    };
  };

  outputs =
    inputs@{
      nixpkgs,
      nix-darwin,
      ...
    }:
    let
      system = "aarch64-darwin";
      pkgs = nixpkgs.legacyPackages.${system};
    in
    {
      darwinConfigurations.mbp = nix-darwin.lib.darwinSystem {
        specialArgs = { inherit inputs; };
        modules = [
          inputs.home-manager.darwinModules.home-manager
          inputs.nix-homebrew.darwinModules.default
          inputs.aranet-monitor.darwinModules.default
          ./modules/common
          ./modules/darwin
          ./hosts/mbp
        ];
      };

      formatter.${system} = pkgs.nixfmt-tree;

      checks.${system} = {
        updates =
          pkgs.runCommand "update-behavior-check"
            {
              src = ./.;
              nativeBuildInputs = with pkgs; [
                jq
                perl
              ];
            }
            ''
              cd "$src"
              bash scripts/test-updates
              touch "$out"
            '';

        prime =
          let
            config = inputs.self.darwinConfigurations.mbp.config;
            hm = config.home-manager.users.${config.system.primaryUser};
          in
          pkgs.runCommand "prime-bootstrap-check"
            {
              src = ./.;
              ACTIVATE_PRIME = pkgs.writeShellScript "activate-prime" hm.home.activation.ensurePrime.data;
            }
            ''
              cd "$src"
              bash scripts/test-prime
              touch "$out"
            '';

        pi-settings =
          let
            config = inputs.self.darwinConfigurations.mbp.config;
            hm = config.home-manager.users.${config.system.primaryUser};
          in
          pkgs.runCommand "pi-settings-check"
            {
              nativeBuildInputs = [ pkgs.jq ];
              ACTIVATE_PI = pkgs.writeShellScript "activate-pi-settings" (
                builtins.replaceStrings [ hm.home.homeDirectory ] [ "$HOME" ]
                  hm.home.activation.writePiPackageSettings.data
              );
            }
            ''
              bash ${./scripts/test-pi-settings}
              touch "$out"
            '';

        deadnix =
          pkgs.runCommand "deadnix-check"
            {
              src = ./.;
              nativeBuildInputs = [ pkgs.deadnix ];
            }
            ''
              cd "$src"
              deadnix --fail .
              touch "$out"
            '';

        formatting =
          pkgs.runCommand "nixfmt-check"
            {
              src = ./.;
              nativeBuildInputs = with pkgs; [
                findutils
                nixfmt
              ];
            }
            ''
              cd "$src"
              find . -name '*.nix' -print0 | xargs -0 nixfmt --check
              touch "$out"
            '';

        shellcheck =
          pkgs.runCommand "shellcheck-check"
            {
              src = ./scripts;
              nativeBuildInputs = [ pkgs.shellcheck ];
            }
            ''
              cd "$src"
              shellcheck *
              touch "$out"
            '';

        shfmt =
          pkgs.runCommand "shfmt-check"
            {
              src = ./scripts;
              nativeBuildInputs = [ pkgs.shfmt ];
            }
            ''
              cd "$src"
              shfmt -d -i 2 -ci *
              touch "$out"
            '';
      };
    };
}
