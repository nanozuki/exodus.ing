# flake.nix provides, for Linux and macOS on x86_64 and aarch64, the checkout-local PostgreSQL service run with
# `nix run .#pg` and the default development shell. The service keeps its data in .direnv/pg and its manager socket
# and logs in .direnv, listens on port 62545 with superuser `exodus` (local connections trusted, TCP connections by
# password), and creates no application database. The shell sets the matching PG* variables and APP_URL and supplies
# Node, pnpm, language servers, pgcli, and flyctl; entering it does not start PostgreSQL.

{
  description = "Description for the project";
  inputs = {
    flake-parts.url = "github:hercules-ci/flake-parts";
    nixpkgs.url = "github:nixos/nixpkgs?ref=nixos-unstable";
    process-compose-flake.url = "github:Platonic-Systems/process-compose-flake";
    services-flake.url = "github:juspay/services-flake";
  };

  outputs =
    inputs@{ flake-parts, ... }:
    flake-parts.lib.mkFlake { inherit inputs; } {
      imports = [ inputs.process-compose-flake.flakeModule ];

      systems = [
        "x86_64-linux"
        "aarch64-linux"
        "aarch64-darwin"
        "x86_64-darwin"
      ];
      perSystem =
        {
          config,
          self',
          inputs',
          pkgs,
          system,
          ...
        }:
        {
          _module.args.pkgs = import inputs.nixpkgs {
            inherit system;
            overlays = [ (import ./flake.workaround.nix) ];
          };

          process-compose.pg = {
            imports = [ inputs.services-flake.processComposeModules.default ];
            cli = {
              preHook = "mkdir -p .direnv";
              options = {
                no-server = false;
                use-uds = true;
                unix-socket = ".direnv/pg.sock";
              };
            };
            defaults.processSettings = { name, ... }: {
              log_location = ".direnv/${name}.log";
            };
            services.postgres.pg = {
              enable = true;
              package = pkgs.postgresql_18;
              port = 62545;
              dataDir = ".direnv/pg";
              superuser = "exodus";
              createDatabase = false;
              initialScript.before = pkgs.writeText "init-postgres.sql" "ALTER ROLE exodus WITH PASSWORD 'exodus';";
              settings.hba_file = toString (
                pkgs.writeText "pg_hba.conf" ''
                  local all all trust
                  host all all 127.0.0.1/32 scram-sha-256
                  host all all ::1/128 scram-sha-256
                ''
              );
            };
          };

          devShells.default = pkgs.mkShell {
            APP_URL = "http://localhost:5173";
            PGHOST = config.process-compose.pg.services.postgres.pg.listen_addresses;
            PGPORT = toString config.process-compose.pg.services.postgres.pg.port;
            PGDATABASE = "exodus-dev";
            PGUSER = "exodus";
            PGPASSWORD = "exodus";
            PGSSLMODE = "disable";
            packages = with pkgs; [
              flyctl
              git
              nodejs
              pgcli
              pnpm
              svelte-language-server
              tailwindcss-language-server
              vtsls
            ];
            shellHook = ''
              export ESLINT_USE_FLAT_CONFIG="true"
            '';
          };
        };
    };
}
