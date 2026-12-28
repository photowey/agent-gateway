#!/usr/bin/env node
import { launchEnvironment } from './config/environment';
import { createGateway, HOST } from './app';
import { createProcessLogger } from './logger';

function main(args = process.argv.slice(2)) {
  const env = launchEnvironment(args);
  const port = Number(env.AGENT_GATEWAY_CODEX_PORT);
  const configPath = env.AGENT_GATEWAY_CODEX_CONFIG;
  const dbPath = env.AGENT_GATEWAY_CODEX_DB;
  const home = env.AGENT_GATEWAY_CODEX_HOME;
  const redirected = args.includes('--stdio-logs');
  const output = createProcessLogger(home, redirected);
  let server;
  try {
    server = createGateway({ home, configPath, dbPath, writeLog: output.log, writeLogFile: !redirected });
  } catch (err) {
    output.error((err as Error).message);
    process.exitCode = 1;
    return;
  }

  server.on('error', err => {
    if (err.code === 'EADDRINUSE') {
      output.log('[gateway] Port ' + port + ' is already in use. Exiting.');
      return;
    }
    output.error('[gateway] Server error: ' + err.message);
    process.exitCode = 1;
  });

  server.listen(port, HOST);
}

if (require.main === module) {
  try { main(); }
  catch (err) {
    console.error((err as Error).message);
    process.exitCode = 1;
  }
}

export { main };
