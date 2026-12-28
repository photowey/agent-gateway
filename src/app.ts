import fs from 'node:fs';
import { createServer, type Server } from 'node:http';
import path from 'node:path';
import { createLogger } from './logger';
import { createConfigStore } from './config/store';
import { openGatewayDatabase } from './config/database';
import { createRouter, HOST as LOOPBACK_HOST } from './http/router';
import { createApiHandler } from './api/handler';
import { createUpstreamClient } from './proxy/client';
import { createProxyHandler } from './proxy/handler';
import { resolveAgent } from './agents';
import { createWebAuth } from './http/web-auth';

const HOST = LOOPBACK_HOST;

type GatewayOptions = {
  home: string;
  configPath?: string;
  dbPath?: string;
  writeLog?: (line: string) => void;
  agent?: string;
  writeLogFile?: boolean;
};

// Create an independent HTTP server. The caller manages the port and process lifecycle.
function createGateway({
  home, configPath = path.join(home, 'config.json'), dbPath = path.join(home, 'app.db'),
  writeLog, agent, writeLogFile = true,
}: GatewayOptions): Server {
  const adapter = resolveAgent(agent);
  const database = openGatewayDatabase({ dbPath, configPath, authPath: path.join(home, 'web-auth.json') });
  let store: ReturnType<typeof createConfigStore>;
  try {
    database.readCredentials();
    store = createConfigStore(database, line => logger.log(line));
  } catch (err) {
    database.close();
    throw err;
  }
  const logger = createLogger(writeLog, () => store.current.log_limit, writeLogFile ? home : undefined);
  const client = createUpstreamClient(adapter.buildTargetUrl);
  const auth = createWebAuth(database);
  const customIndex = path.join(home, 'index.html');
  const indexPath = fs.existsSync(customIndex) ? customIndex : path.join(__dirname, '../public/index.html');

  const server = createServer(createRouter({
    indexPath,
    loginPath: path.join(__dirname, '../public/login.html'),
    adapter,
    auth,
    logger,
    handleApi: createApiHandler({ store, client, logger, agent: adapter, makeProbe: adapter.makeProbe }),
    handleProxy: createProxyHandler({ store, client, logger, prepareBody: adapter.prepareBody }),
  }));

  server.on('listening', () => {
    const active = store.current.upstreams.find(up => up.id === store.current.active);
    logger.log(active ? 'Gateway started. Active upstream: ' + active.name
      : 'Gateway started. Add or select an upstream in the dashboard.');
    const bound = server.address();
    if (bound && typeof bound !== 'string') {
      const address = 'http://' + HOST + ':' + bound.port;
      logger.log('Dashboard: ' + address);
      logger.log('Proxy API: ' + address + '/v1');
      logger.log('Configuration database: ' + dbPath);
    }
  });
  server.once('close', () => {
    client.close();
    store.flush();
    database.close();
  });
  return server;
}

export { createGateway, HOST, type GatewayOptions };
