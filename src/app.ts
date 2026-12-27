import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createLogger } from './logger';
import { createConfigStore } from './config/store';
import { createRouter, HOST } from './http/router';
import { createApiHandler } from './api/handler';
import { createUpstreamClient } from './proxy/client';
import { createProxyHandler } from './proxy/handler';
import { resolveAgent } from './agents';
import { createWebAuth } from './http/web-auth';

type GatewayOptions = { home: string; configPath?: string; writeLog?: (line: string) => void; agent?: string; writeLogFile?: boolean };

// Create an independent HTTP server. The caller manages the port and process lifecycle.
function createGateway({ home, configPath = path.join(home, 'config.json'), writeLog, agent, writeLogFile = true }: GatewayOptions) {
  const adapter = resolveAgent(agent);
  const store = createConfigStore(configPath, line => logger.log(line));
  const logger = createLogger(writeLog, () => store.current.log_limit, writeLogFile ? home : undefined);
  const client = createUpstreamClient(adapter.buildTargetUrl);
  const auth = createWebAuth(home);
  const customIndex = path.join(home, 'index.html');
  const indexPath = fs.existsSync(customIndex) ? customIndex : path.join(__dirname, '../public/index.html');

  const server = http.createServer(createRouter({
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
    logger.log('启动完成。当前活跃上游 ' + (active ? active.name : '未设置，请打开管理界面添加或选择'));
    const bound = server.address();
    if (bound && typeof bound !== 'string') {
      const address = 'http://' + HOST + ':' + bound.port;
      logger.log('管理界面:  ' + address);
      logger.log('API 代理:  ' + address + '/v1');
      logger.log('配置保存:  ' + configPath);
    }
  });
  server.on('close', () => {
    client.close();
    store.flush();
  });
  return server;
}

export { createGateway, HOST };
