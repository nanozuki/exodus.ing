# flake.workaround.nix is a nixpkgs overlay for temporary upstream package workarounds.
# Remove each entry (and this file once empty) after nixpkgs ships a fix.

final: prev: {
  # On Darwin, flyctl's TestVersionWithoutHostname invokes sandbox-exec,
  # which fails inside Nix's Seatbelt build sandbox. Remove once nixpkgs skips it on Darwin.
  flyctl =
    if prev.stdenv.hostPlatform.isDarwin then
      prev.lib.warnIf (prev.flyctl.version != "0.5.28")
        "flyctl workaround in flake.workaround.nix targets 0.5.28 (got ${prev.flyctl.version}); check if it can be removed."
        (
          prev.flyctl.overrideAttrs (old: {
            checkFlags =
              let
                existing = prev.lib.toList (old.checkFlags or [ ]);
                skipFlags = builtins.filter (prev.lib.hasPrefix "-skip=") existing;
                otherFlags = builtins.filter (f: !(prev.lib.hasPrefix "-skip=" f)) existing;
                skipPattern = prev.lib.concatStringsSep "|" (
                  (map (prev.lib.removePrefix "-skip=") skipFlags) ++ [ "^TestVersionWithoutHostname$" ]
                );
              in
              otherFlags ++ [ "-skip=${skipPattern}" ];
          })
        )
    else
      prev.flyctl;
}
