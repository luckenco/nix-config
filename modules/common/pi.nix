{ pkgs, ... }:
let
  piAgentsMd = pkgs.writeText "pi-agent-AGENTS.md" (builtins.readFile ./pi/AGENTS.md);
  agentBreakdown = pkgs.writeShellScriptBin "agent-breakdown" ''
    exec ${pkgs.nodejs_24}/bin/node --no-warnings ${./pi/agent-breakdown.mjs} "$@"
  '';
  piBreakdown = pkgs.writeShellScriptBin "pi-breakdown" ''
    exec ${pkgs.nodejs_24}/bin/node --no-warnings ${./pi/agent-breakdown.mjs} --harness pi --group model "$@"
  '';
  json = pkgs.formats.json { };
  managedPiSettings = json.generate "pi-agent-managed-settings.json" {
    defaultTools = [ "+codemode" ];
    packages = [
      {
        source = "npm:pi-web-access";
      }
      {
        source = "npm:@plannotator/pi-extension";
      }
    ];
  };
  managedPiWebSearch = json.generate "pi-agent-managed-web-search.json" {
    toolExposure = "deferred";
    toolActivation = "none";
    tools = {
      sourceCheck = {
        enabled = false;
      };
    };
  };
  managedPiMcp = json.generate "pi-agent-managed-mcp.json" {
    mcpServers = {
      linear = {
        url = "https://mcp.linear.app/mcp";
      };
      chrome-devtools = {
        command = "${pkgs.bun}/bin/bunx";
        args = [
          "chrome-devtools-mcp@latest"
          "--no-usage-statistics"
          "--no-performance-crux"
          "--redact-network-headers"
        ];
        description = "Debug Chrome pages, JavaScript, network requests, and browser performance.";
      };
    };
  };
in
{
  environment.systemPackages = [
    agentBreakdown
    piBreakdown
  ];

  home-manager.sharedModules = [
    (
      { config, lib, ... }:
      {
        home.activation.writePiPackageSettings = lib.hm.dag.entryAfter [ "writeBoundary" ] ''
          (
            set -e
            if [ -v DRY_RUN ]; then
              exit 0
            fi

            agent_dir="${config.home.homeDirectory}/.pi/agent"
            target="$agent_dir/settings.json"
            web_target="$agent_dir/web-search.json"
            mkdir -p "$agent_dir"

            tmp="$(${pkgs.coreutils}/bin/mktemp "$target.XXXXXX")"
            web_tmp="$(${pkgs.coreutils}/bin/mktemp "$web_target.XXXXXX")"
            trap 'rm -f "$tmp" "$web_tmp"' EXIT

            if [ -f "$target" ]; then
              ${pkgs.jq}/bin/jq -s '.[0] * .[1]' "$target" "${managedPiSettings}" > "$tmp"
            else
              ${pkgs.coreutils}/bin/cp "${managedPiSettings}" "$tmp"
            fi
            ${pkgs.coreutils}/bin/chmod 0644 "$tmp"
            ${pkgs.coreutils}/bin/mv -f "$tmp" "$target"

            if [ -f "$web_target" ]; then
              ${pkgs.jq}/bin/jq -s '.[0] * .[1]' "$web_target" "${managedPiWebSearch}" > "$web_tmp"
            else
              ${pkgs.coreutils}/bin/cp "${managedPiWebSearch}" "$web_tmp"
            fi
            ${pkgs.coreutils}/bin/chmod 0600 "$web_tmp"
            ${pkgs.coreutils}/bin/mv -f "$web_tmp" "$web_target"

            ${pkgs.coreutils}/bin/install -m 0644 "${managedPiMcp}" "$agent_dir/mcp.json"
            ${pkgs.coreutils}/bin/install -Dm 0644 "${./pi/extensions/codex-fast.ts}" "$agent_dir/extensions/codex-fast.ts"
            ${pkgs.coreutils}/bin/install -Dm 0644 "${./pi/prompts/implement.md}" "$agent_dir/prompts/implement.md"
            ${pkgs.coreutils}/bin/install -Dm 0644 "${./pi/prompts/handoff.md}" "$agent_dir/prompts/handoff.md"
            ${pkgs.coreutils}/bin/install -Dm 0644 "${./pi/prompts/verify-pr.md}" "$agent_dir/prompts/verify-pr.md"
            ${pkgs.coreutils}/bin/install -Dm 0644 "${./pi/prompts/blast-radius.md}" "$agent_dir/prompts/blast-radius.md"
            ${pkgs.coreutils}/bin/install -Dm 0644 "${piAgentsMd}" "${config.home.homeDirectory}/.pi/AGENTS.md"

            ${pkgs.coreutils}/bin/rm -f \
              "$agent_dir/AGENTS.md" \
              "$agent_dir/mcp.json.rea.backup" \
              "$agent_dir/extensions/notify.ts" \
              "$agent_dir/extensions/subagent.json"
            ${pkgs.coreutils}/bin/rm -rf "$agent_dir/git/github.com/luckenco/pinnacle"
          )
        '';
      }
    )
  ];
}
