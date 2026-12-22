// Entry point for Phusion Passenger (cPanel "Setup Node.js App"): starts the remote (HTTP) mode.
// Build first (npm run build), and run `node dist/index.js remote-setup` once in the terminal.
process.env.CPANEL_MCP_MODE = "remote";
import("./dist/index.js");
