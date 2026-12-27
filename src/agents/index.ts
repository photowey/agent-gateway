import codex from './codex';

export type AgentNavigation = {
  current: string;
  agents: { id: string; name: string; dashboard: string }[];
};

const agents = new Map([[codex.id, codex]]);

function resolveAgent(id = codex.id) {
  const agent = agents.get(id);
  if (!agent) throw new Error('Unsupported agent: ' + id);
  return agent;
}

export { resolveAgent };
