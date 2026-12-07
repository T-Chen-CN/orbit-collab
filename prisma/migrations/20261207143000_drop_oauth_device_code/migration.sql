-- Drop legacy MCP OAuthDeviceCode table (Orbit MCP now uses pure OAuth 2.1 + PKCE)
DROP TABLE IF EXISTS "OAuthDeviceCode";

-- Update McpToken default source to OAUTH
ALTER TABLE "McpToken" ALTER COLUMN "source" SET DEFAULT 'OAUTH';
