{
  description = "your430 dev shell";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
  };

  outputs = { self, nixpkgs, ... }:
    let
      systems = [
        "x86_64-linux"
        "aarch64-linux"
        "x86_64-darwin"
        "aarch64-darwin"
      ];
      forAllSystems = f: nixpkgs.lib.genAttrs systems (system: f {
        inherit system;
        pkgs = nixpkgs.legacyPackages.${system};
      });
    in
    {
      devShells = forAllSystems ({ pkgs, ... }: {
        default = pkgs.mkShell {
          # ja: Astro 本体は Nix に無いため、Node と pnpm だけを Nix で固定し、astro・wrangler は pnpm で入れる。
          buildInputs = [
            pkgs.nodejs_22
            pkgs.pnpm
          ];

          shellHook = ''
            echo "💿 your430 dev shell"
            echo "   node:     $(node --version)"
            echo "   pnpm:     $(pnpm --version)"
          '';
        };
      });
    };
}
