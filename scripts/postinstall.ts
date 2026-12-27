import path from 'node:path';
import { provisionGatewayMasterKey } from '../src/config/database';
import { resolveEnvironment } from '../src/config/environment';
import { StorageError } from '../src/config/key-storage';

export function main() {
  try {
    const installDirectory = process.env.INIT_CWD;
    if (installDirectory && path.isAbsolute(installDirectory)) process.chdir(installDirectory);
    const env = resolveEnvironment();
    provisionGatewayMasterKey({
      dbPath: env.AGENT_GATEWAY_CODEX_DB,
      configPath: env.AGENT_GATEWAY_CODEX_CONFIG,
      authPath: path.join(env.AGENT_GATEWAY_CODEX_HOME, 'web-auth.json'),
    });
  } catch (err) {
    const detail = err instanceof StorageError ? ' ' + err.message : '';
    console.warn('[agent-gateway] Could not provision the master key during installation. Startup will check the key database.' + detail);
  }
}

if (require.main === module) main();
